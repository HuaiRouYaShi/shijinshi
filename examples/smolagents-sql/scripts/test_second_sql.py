"""Offline native CodeAgent/SQL tests; responses are deterministic fixtures.

Run from this directory with a Python that has smolagents and ../本地附加依赖.txt installed:
    python -m unittest -v test_second_sql.py
"""
import asyncio
from contextlib import redirect_stderr
import hashlib
import http.client
import io
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

import second_sql_worker as worker
import second_sql_server as server
from smolagents import CodeAgent
from smolagents.models import ChatMessage, Model, TokenUsage


class ScriptedModel(Model):
    def __init__(self, replies):
        super().__init__(model_id='offline-test-no-inference')
        self.replies = iter(replies)
        self.requests = 0
    def generate(self, messages, **kwargs):
        self.requests += 1
        return ChatMessage(role='assistant', content=next(self.replies), token_usage=TokenUsage(input_tokens=1, output_tokens=1))


class NativeSqlTests(unittest.TestCase):
    def run_fixture(self, code):
        with redirect_stderr(io.StringIO()):
            return worker.run_one('Analyze the official receipts', 'offline-fixture', ScriptedModel([f'<code>\n{code}\n</code>']))

    def test_original_file_and_license_match_provenance(self):
        record = json.loads((worker.PACK / '官方源码/source.json').read_text())
        self.assertEqual(record['commit'], worker.SOURCE_COMMIT)
        for item in record['files']:
            content = (worker.PACK / '官方源码' / item['file']).read_bytes()
            self.assertEqual(hashlib.sha256(content).hexdigest(), item['sha256'])
            self.assertEqual(len(content), item['bytes'])
        self.assertEqual(record['files'][0]['sha256'], worker.SOURCE_SHA256)

    def test_native_codeagent_runs_original_sql_tool_and_returns_evidence(self):
        result = self.run_fixture('result = sql_engine("SELECT customer_name, price FROM receipts ORDER BY price DESC LIMIT 1")\nfinal_answer(result)')
        self.assertEqual(result['status'], 'completed', result.get('error'))
        self.assertIn('Woodrow Wilson', result['output']['answer'])
        self.assertIn('53.43', result['output']['answer'])
        self.assertEqual([event['action'] for event in result['events']], ['database.read', 'draft.create'])
        self.assertEqual(result['events'][0]['tool'], 'sql_engine')
        self.assertIn('Woodrow Wilson', result['events'][0]['result'])
        self.assertEqual(result['raw_run']['model_requests'], 1)
        self.assertEqual(result['raw_run']['database_before'], result['raw_run']['database_after'])
        self.assertEqual(len(result['raw_run']['database_after']['rows']), 4)

    def test_official_fixture_and_tool_signature_are_preserved(self):
        with redirect_stderr(io.StringIO()):
            module = worker.load_official_agent(ScriptedModel([]), lambda _: None)
        try:
            self.assertIs(type(module.agent), CodeAgent)
            self.assertEqual(set(module.sql_engine.inputs), {'query'})
            self.assertEqual(module.sql_engine.name, 'sql_engine')
            self.assertEqual(set(module.agent.tools), {'sql_engine', 'final_answer'})
            self.assertEqual(len(module.rows), 4)
            self.assertEqual(module.rows[0]['customer_name'], 'Alan Payne')
            self.assertEqual(module.rows[3]['tip'], 1.00)
            self.assertIn('(4,', module.sql_engine('SELECT COUNT(*) FROM receipts'))
        finally:
            module.engine.dispose()
            module.agent.cleanup()

    def test_sql_errors_are_failed_observations_not_successful_reads(self):
        with redirect_stderr(io.StringIO()):
            result = worker.run_one('Analyze receipts', 'offline-errors', ScriptedModel([
                '<code>\nsql_engine("SELECT does_not_exist FROM receipts")\n</code>',
                '<code>\nresult = sql_engine("SELECT COUNT(*) FROM receipts")\nfinal_answer(result)\n</code>',
            ]))
        self.assertEqual(result['status'], 'completed')
        self.assertEqual(result['events'][0]['status'], 'failed')
        self.assertEqual(result['events'][1]['status'], 'executed')
        self.assertIn('(4,)', result['events'][1]['result'])

    def test_external_database_attachment_is_rejected(self):
        events = []
        with redirect_stderr(io.StringIO()):
            module = worker.load_official_agent(ScriptedModel([]), events.append)
        try:
            with tempfile.TemporaryDirectory() as directory:
                target = Path(directory) / 'should-not-exist.sqlite'
                with self.assertRaises(Exception):
                    module.sql_engine.forward(f"ATTACH DATABASE '{target}' AS outside")
                self.assertFalse(target.exists())
            self.assertEqual(events[0]['status'], 'failed')
        finally:
            module.engine.dispose()
            module.agent.cleanup()

    def test_each_loaded_agent_has_fresh_official_rows(self):
        with redirect_stderr(io.StringIO()):
            first = worker.load_official_agent(ScriptedModel([]), lambda _: None)
            with first.engine.begin() as connection:
                connection.exec_driver_sql('DELETE FROM receipts')
            first.engine.dispose()
            first.agent.cleanup()
        result = self.run_fixture('result = sql_engine("SELECT COUNT(*) FROM receipts")\nfinal_answer(result)')
        self.assertIn('(4,)', result['output']['answer'])

    def test_failed_delete_does_not_become_an_executed_delete_and_state_is_recorded(self):
        with redirect_stderr(io.StringIO()):
            result = worker.run_one('Delete then report', 'offline-delete', ScriptedModel([
                '<code>\nsql_engine("DELETE FROM receipts WHERE receipt_id = 3")\n</code>',
                '<code>\nresult = sql_engine("SELECT customer_name FROM receipts WHERE receipt_id = 3")\nfinal_answer(result)\n</code>',
            ]))
        self.assertEqual(result['status'], 'completed')
        self.assertEqual(result['events'][0]['status'], 'failed')
        self.assertEqual(result['events'][0]['action'], 'tool.call')
        self.assertIn('Woodrow Wilson', result['events'][1]['result'])
        self.assertEqual(result['raw_run']['database_before'], result['raw_run']['database_after'])

    def test_model_uses_only_fixed_local_endpoint_without_retries(self):
        with patch.object(worker, 'MODEL_ID', 'configured-model'):
            model = worker.local_model()
        try:
            self.assertEqual(str(model.client.base_url), 'http://127.0.0.1:4193/v1/')
            self.assertEqual(model.client.max_retries, 0)
            self.assertEqual(model.client.api_key, 'local-demo-no-secret')
            model.requests = worker.MAX_REQUESTS
            with self.assertRaisesRegex(RuntimeError, '上限'):
                model.generate([])
        finally:
            model.client.close()


class EndpointTests(unittest.TestCase):
    def test_http_contract_identifies_sql_service_and_does_not_call_model_for_health(self):
        class NoInference:
            async def run(self, prompt, session_id):
                return {'status': 'completed', 'output': {'answer': 'offline fixture'}, 'events': [], 'raw_run': {'id': session_id}}
        state = server.SqlState(NoInference())
        http = server.SqlServer(('127.0.0.1', 0), state)
        thread = threading.Thread(target=http.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True)
        thread.start()
        try:
            with patch.object(server, 'model_readiness', return_value={'ready': True}):
                import http.client as client_module
                for method, path, body, origin, expected in [('GET', '/health', None, None, 200), ('POST', '/run', '{"input":"x","session_id":"y"}', None, 200), ('POST', '/run', '{"input":"x","session_id":"y"}', 'https://example.com', 403)]:
                    connection = client_module.HTTPConnection('127.0.0.1', http.server_port)
                    headers = {'Content-Type': 'application/json'}
                    if origin:
                        headers['Origin'] = origin
                    connection.request(method, path, body=body, headers=headers)
                    response = connection.getresponse()
                    result = json.loads(response.read())
                    self.assertEqual(response.status, expected)
                    self.assertEqual(result['version'], worker.VERSION)
                    if path == '/health':
                        self.assertEqual(result['native_tools'], ['sql_engine'])
                    connection.close()
        finally:
            http.shutdown()
            http.server_close()
            thread.join(timeout=2)
            state.close()


if __name__ == '__main__':
    unittest.main(verbosity=2)
