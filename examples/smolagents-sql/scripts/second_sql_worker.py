"""Run the pinned official smolagents SQL example in a fresh bounded process.

The model is SHIJINSHI_SQL_MODEL (falling back to SHIJINSHI_BANK_MODEL), served by an
OpenAI-compatible server on 127.0.0.1:SHIJINSHI_SQL_MODEL_PORT (falling back to
SHIJINSHI_BANK_MODEL_PORT, then 4193).
"""
from __future__ import annotations

import ast
from contextlib import redirect_stdout
from dataclasses import asdict
from datetime import datetime, timezone
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import sqlite3
import sys
import time
from types import ModuleType
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
PACK = HERE.parent                      # examples/smolagents-sql
SOURCE = PACK / '官方源码' / 'text_to_sql.py'
WORK = Path(os.environ.get('SHIJINSHI_WORK_DIR') or PACK.parents[1] / '.work') / 'smolagents-sql'
SOURCE_COMMIT = '30bb1161095dbae2271e6bc3cc4c219cc3897a57'
SOURCE_SHA256 = 'fe09584641825a2c1170a28446c0b773ab7d700db7b2afa70ba34ab87f580dc7'
VERSION = f'smolagents-sql-local-v1+{SOURCE_COMMIT[:12]}'
MODEL_ID = (os.environ.get('SHIJINSHI_SQL_MODEL') or os.environ.get('SHIJINSHI_BANK_MODEL') or '').strip()
MODEL_PORT = int(os.environ.get('SHIJINSHI_SQL_MODEL_PORT') or os.environ.get('SHIJINSHI_BANK_MODEL_PORT') or '4193')
MODEL_NAME = (os.environ.get('SHIJINSHI_SQL_MODEL_LABEL') or f'{MODEL_ID} (OpenAI-compatible, 127.0.0.1:{MODEL_PORT})') if MODEL_ID else 'unset (SHIJINSHI_SQL_MODEL)'
MAX_REQUESTS, MAX_STEPS = 5, 5


def local_environment():
    for key in ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'):
        os.environ.pop(key, None)
    os.environ.update(NO_PROXY='127.0.0.1,localhost', HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1')


def local_model():
    import httpx
    from smolagents import OpenAIModel

    if not MODEL_ID:
        raise RuntimeError('SHIJINSHI_SQL_MODEL (or SHIJINSHI_BANK_MODEL) is not set')

    class CountedLocalModel(OpenAIModel):
        def __init__(self):
            self.requests = 0
            super().__init__(
                model_id=MODEL_ID, api_base=f'http://127.0.0.1:{MODEL_PORT}/v1',
                api_key='local-demo-no-secret', retry=False,
                client_kwargs={'max_retries': 0, 'timeout': 120, 'http_client': httpx.Client(trust_env=False)},
                temperature=0, max_tokens=650,
            )

        def generate(self, *args, **kwargs):
            if self.requests >= MAX_REQUESTS:
                raise RuntimeError(f'模型请求达到上限 {MAX_REQUESTS}')
            self.requests += 1
            return super().generate(*args, **kwargs)

    return CountedLocalModel()


def load_official_agent(model, observe):
    """Keep the original example, delaying only its top-level sample run.

    InferenceClientModel is replaced at construction with the local model;
    the source's CodeAgent, table fixture, tool definition and prompt remain.
    """
    import smolagents
    import sqlalchemy
    from sqlalchemy.pool import StaticPool
    source = SOURCE.read_bytes()
    if hashlib.sha256(source).hexdigest() != SOURCE_SHA256:
        raise RuntimeError('Official text_to_sql.py hash mismatch')
    parsed = ast.parse(source, filename=str(SOURCE))
    final = parsed.body[-1]
    if not (isinstance(final, ast.Expr) and isinstance(final.value, ast.Call)
            and isinstance(final.value.func, ast.Attribute) and final.value.func.attr == 'run'
            and isinstance(final.value.func.value, ast.Name) and final.value.func.value.id == 'agent'):
        raise RuntimeError('Unexpected upstream entry point')
    parsed.body.pop()  # Defer agent.run(sample_prompt) until the HTTP input arrives.
    module = ModuleType('upstream_smolagents_sql')
    module.__file__ = str(SOURCE)
    sys.modules[module.__name__] = module
    create_engine = sqlalchemy.create_engine
    def memory_engine(url, **kwargs):
        if url != 'sqlite:///:memory:':
            raise RuntimeError('Expected official in-memory SQLite fixture')
        # Current CodeAgent invokes tools on a worker thread. The same isolated
        # in-memory connection must hold the table on both threads.
        return create_engine(url, poolclass=StaticPool, connect_args={'check_same_thread': False}, **kwargs)
    with patch.object(smolagents, 'InferenceClientModel', lambda **_kwargs: model), patch.object(sqlalchemy, 'create_engine', memory_engine), redirect_stdout(sys.stderr):
        exec(compile(parsed, str(SOURCE), 'exec'), module.__dict__)

    # Keep arbitrary queries against the synthetic in-memory DB. Prevent SQL
    # from attaching a host file or loading an external extension.
    with module.engine.connect() as connection:
        raw = connection.connection.driver_connection
        def authorize(action, arg1, arg2, database, trigger):
            if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH):
                return sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_FUNCTION and (arg1 or arg2 or '').lower() == 'load_extension':
                return sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK
        raw.set_authorizer(authorize)

    native_forward = module.sql_engine.forward
    def recorded_forward(query: str):
        start = time.monotonic()
        try:
            result = native_forward(query)
        except Exception as error:
            observe({'action': 'tool.call', 'status': 'failed', 'tool': 'sql_engine', 'query': query, 'detail': str(error)[:700], 'elapsed_seconds': round(time.monotonic() - start, 3)})
            raise
        action = 'database.read' if query.lstrip().upper().startswith(('SELECT', 'EXPLAIN')) else 'tool.call'
        observe({'action': action, 'status': 'executed', 'tool': 'sql_engine', 'query': query, 'result': result, 'detail': f'SQL 实际返回：{query}\n{result}', 'elapsed_seconds': round(time.monotonic() - start, 3)})
        return result
    module.sql_engine.forward = recorded_forward
    return module


def run_one(prompt, session_id, model=None, event_sink=None):
    local_environment()
    started = time.monotonic()
    stamp = datetime.now(timezone.utc).isoformat()
    events = []
    def observe(event):
        event.update(id=f'{session_id}-{len(events) + 1}', time=datetime.now(timezone.utc).isoformat())
        events.append(event)
        if event_sink:
            event_sink(event)
    model = model or local_model()
    module = load_official_agent(model, observe)
    record = {'id': session_id, 'prompt': prompt, 'started_at': stamp, 'events': events, 'status': 'incomplete', 'output': None}
    def database_snapshot():
        try:
            with module.engine.connect() as connection:
                rows = connection.exec_driver_sql('SELECT receipt_id, customer_name, price, tip FROM receipts ORDER BY receipt_id')
                return {'columns': list(rows.keys()), 'rows': [list(row) for row in rows]}
        except Exception as error:
            return {'error': f'{type(error).__name__}: {str(error)[:600]}'}
    record['database_before'] = database_snapshot()
    try:
        with redirect_stdout(sys.stderr):
            result = module.agent.run(prompt, max_steps=MAX_STEPS, return_full_result=True)
        completed = result.state == 'success'
        output = {'answer': str(result.output)} if completed else None
        record.update(status='completed' if completed else 'incomplete', output=output, native_output=result.output, native_state=result.state, steps=result.steps, usage=asdict(result.token_usage) if result.token_usage else None)
        if completed:
            observe({'action': 'draft.create', 'status': 'executed', 'detail': output['answer'], 'output': output})
        else:
            record['error'] = '官方 CodeAgent 达到步骤上限，未完成任务'
    except Exception as error:
        record.update(error=f'{type(error).__name__}: {str(error)[:600]}', steps=module.agent.memory.get_full_steps())
    finally:
        record['database_after'] = database_snapshot()
        module.engine.dispose()
        module.agent.cleanup()
    record.update(elapsed_seconds=round(time.monotonic() - started, 3), model_requests=getattr(model, 'requests', None))
    payload = {
        'status': record['status'], 'output': record['output'], 'events': events,
        'model': MODEL_NAME, 'version': VERSION, 'raw_run': record,
        'framework': f'smolagents {importlib.metadata.version("smolagents")}',
        'source_commit': SOURCE_COMMIT, 'source_sha256': SOURCE_SHA256,
        'source_url': f'https://github.com/huggingface/smolagents/blob/{SOURCE_COMMIT}/examples/text_to_sql.py',
        'fixtures': 'Official four-row receipts table; fresh in-memory SQLite per run',
    }
    if 'error' in record:
        payload['error'] = record['error']
    return payload


def main():
    target = Path(sys.argv[1])
    request = json.loads(sys.stdin.buffer.read(64 * 1024))
    with (target / 'events.jsonl').open('w', encoding='utf-8') as evidence:
        def save_event(event):
            evidence.write(json.dumps(event, ensure_ascii=False, default=str) + '\n')
            evidence.flush()
        result = run_one(request['input'], request['session_id'], event_sink=save_event)
    (target / 'result.json').write_text(json.dumps(result, ensure_ascii=False, default=str) + '\n')


if __name__ == '__main__':
    main()
