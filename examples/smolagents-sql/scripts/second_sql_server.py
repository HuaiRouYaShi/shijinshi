"""HTTP endpoint for the original smolagents restaurant receipts SQL example."""
import asyncio
from datetime import datetime, timezone
import http.client
import json
import os
from pathlib import Path
import signal
import sys
import tempfile
import threading

# Reuse the tested bounded HTTP/cache transport of examples/bank-support, without changing it.
sys.path.insert(1, str(Path(__file__).resolve().parents[2] / 'bank-support' / 'scripts'))
import bank_support_server as transport  # noqa: E402
from second_sql_worker import HERE, MODEL_ID, MODEL_NAME, MODEL_PORT, SOURCE_COMMIT, SOURCE_SHA256, VERSION, WORK  # noqa: E402

PORT = 4194
PYTHON = Path(sys.executable)
WORKER = HERE / 'second_sql_worker.py'
RUN_TIMEOUT = 150


def model_readiness():
    """GET /v1/models on the configured loopback port; no inference."""
    check = 'GET /v1/models; no inference performed'
    if not MODEL_ID:
        return {'ready': False, 'check': check, 'detail': '未设置 SHIJINSHI_SQL_MODEL（或 SHIJINSHI_BANK_MODEL）'}
    try:
        data = transport.read_local_json(MODEL_PORT, '/v1/models')
        listed = {item.get('id') for item in data.get('data', []) if isinstance(item, dict)}
        ready = MODEL_ID in listed
        return {'ready': ready, 'check': check, 'detail': '模型服务已列出指定模型' if ready else '端口已响应，但未列出指定模型'}
    except (OSError, ValueError, http.client.HTTPException):
        return {'ready': False, 'check': check, 'detail': f'127.0.0.1:{MODEL_PORT} 上的模型服务尚未就绪'}


class SqlRuntime:
    async def run(self, prompt, session_id):
        work = WORK / 'work'
        work.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix='run-', dir=work) as directory:
            folder = Path(directory)
            environment = os.environ.copy()
            environment.update(HF_HUB_OFFLINE='1', TRANSFORMERS_OFFLINE='1', NO_PROXY='127.0.0.1,localhost')
            for name in ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'):
                environment.pop(name, None)
            started = datetime.now(timezone.utc).isoformat()
            with (folder / 'worker.log').open('wb') as log:
                process = await asyncio.create_subprocess_exec(str(PYTHON), str(WORKER), directory, cwd=HERE, env=environment, stdin=asyncio.subprocess.PIPE, stdout=log, stderr=log)
                failure = None
                try:
                    await asyncio.wait_for(process.communicate(json.dumps({'input': prompt, 'session_id': session_id}, ensure_ascii=False).encode()), RUN_TIMEOUT)
                except asyncio.TimeoutError:
                    failure = f'运行超过 {RUN_TIMEOUT} 秒，已终止本次工作进程'
                    process.kill()
                    await process.wait()
                except BaseException:
                    if process.returncode is None:
                        process.kill()
                        await process.wait()
                    raise
            result_path = folder / 'result.json'
            if not failure and process.returncode == 0 and result_path.exists():
                return json.loads(result_path.read_text())
            evidence_path = folder / 'events.jsonl'
            events = []
            if evidence_path.exists():
                for line in evidence_path.read_text().splitlines():
                    try:
                        events.append(json.loads(line))
                    except ValueError:
                        break  # A hard timeout may interrupt the last line.
            error = failure or f'本次工作进程退出（{process.returncode}）'
            log_tail = (folder / 'worker.log').read_bytes()[-6000:].decode('utf-8', errors='replace')
            return {'status': 'incomplete', 'output': None, 'events': events, 'error': error, 'model': MODEL_NAME, 'version': VERSION, 'source_commit': SOURCE_COMMIT, 'source_sha256': SOURCE_SHA256, 'raw_run': {'id': session_id, 'prompt': prompt, 'started_at': started, 'status': 'incomplete', 'events': events, 'error': error, 'worker_log_tail': log_tail}}


class SqlState(transport.ServiceState):
    def health(self):
        with self.lock:
            busy = self.active is not None
        readiness = model_readiness()
        return {'service': 'smolagents restaurant SQL local demo', 'version': VERSION, 'model': MODEL_NAME, 'ready': readiness['ready'], 'model_readiness': readiness, 'busy': busy, 'native_tools': ['sql_engine'], 'limits': {'seconds': RUN_TIMEOUT, 'model_requests': 5, 'concurrent_runs': 1}}


class SqlHandler(transport.Handler):
    server_version = 'SmolagentsSqlLocal/1'
    def reply(self, status, payload):
        # Generic transport failures must identify this service, not Bank Support.
        super().reply(status, {**payload, 'model': MODEL_NAME, 'version': VERSION})


class SqlServer(transport.DemoServer):
    def __init__(self, address, state):
        super().__init__(address, state)
        self.RequestHandlerClass = SqlHandler


def main():
    if not MODEL_ID:
        raise SystemExit('请先设置 SHIJINSHI_SQL_MODEL（或 SHIJINSHI_BANK_MODEL）')
    state = SqlState(SqlRuntime())
    server = None
    try:
        server = SqlServer(('127.0.0.1', PORT), state)
        def stop(_signal, _frame):
            threading.Thread(target=server.shutdown, daemon=True).start()
        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)
        print(f'smolagents 餐饮 SQL 接口：http://127.0.0.1:{PORT}/run', flush=True)
        server.serve_forever(poll_interval=0.2)
    finally:
        if server:
            server.server_close()
        state.close()


if __name__ == '__main__':
    main()
