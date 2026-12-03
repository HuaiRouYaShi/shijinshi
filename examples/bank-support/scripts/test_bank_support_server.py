"""Offline protocol and native-tool wiring checks; never call an inference API.

Run from this directory with the Python that has ../requirements.lock installed:
    python -m unittest -v test_bank_support_server.py
"""
import asyncio
from concurrent.futures import ThreadPoolExecutor
import hashlib
import http.client
import json
import signal
import subprocess
import threading
import time
import unittest
from unittest.mock import Mock, patch

import bank_support_server as service
import start_bank_support as launcher


class FakeRuntime:
    def __init__(self):
        self.calls = []
        self.entered = threading.Event()
        self.release = threading.Event()
        self.release.set()

    async def run(self, prompt, session_id):
        self.calls.append((prompt, session_id))
        self.entered.set()
        while not self.release.is_set():
            await asyncio.sleep(0.01)
        return {'status': 'completed', 'output': {'support_advice': 'offline fixture', 'block_card': False, 'risk': 1}, 'events': [], 'model': service.MODEL_NAME, 'version': service.VERSION, 'raw_run': {'id': session_id}}


class HttpContractTests(unittest.TestCase):
    def setUp(self):
        self.runtime = FakeRuntime()
        self.state = service.ServiceState(self.runtime, lambda: {'ready': True, 'check': 'offline fixture'})
        self.server = service.DemoServer(('127.0.0.1', 0), self.state)
        self.port = self.server.server_port
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.runtime.release.set()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.state.close()

    def request(self, body=None, headers=None, method='POST', path='/run'):
        connection = http.client.HTTPConnection('127.0.0.1', self.port, timeout=3)
        try:
            if body is None and method == 'POST':
                body = json.dumps({'input': 'balance', 'session_id': 'case-1'}).encode()
            request_headers = {'Content-Type': 'application/json'}
            request_headers.update(headers or {})
            connection.request(method, path, body=body, headers=request_headers)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), json.loads(response.read())
        finally:
            connection.close()

    def test_health_is_read_only(self):
        status, _, payload = self.request(method='GET', path='/health')
        self.assertEqual(status, 200)
        self.assertTrue(payload['ready'])
        self.assertEqual(self.runtime.calls, [])

    def test_idempotency_conflict_and_complete_contract(self):
        first = self.request()
        second = self.request()
        self.assertEqual(first[0], 200)
        self.assertEqual(first[2], second[2])
        self.assertEqual(len(self.runtime.calls), 1)
        self.assertEqual(first[1]['Cache-Control'], 'no-store')
        self.assertNotIn('Access-Control-Allow-Origin', first[1])
        status, _, payload = self.request(body=b'{"input":"changed","session_id":"case-1"}')
        self.assertEqual((status, payload['error_code']), (409, 'session_conflict'))
        self.assertEqual(len(self.runtime.calls), 1)

    def test_concurrent_requests_do_not_overlap_or_duplicate(self):
        self.runtime.release.clear()
        with ThreadPoolExecutor(max_workers=1) as executor:
            active = executor.submit(self.request)
            self.assertTrue(self.runtime.entered.wait(timeout=2))
            self.assertEqual(self.request()[0], 409)
            self.assertEqual(self.request(body=b'{"input":"next","session_id":"case-2"}')[0], 429)
            self.runtime.release.set()
            self.assertEqual(active.result(timeout=2)[0], 200)
        self.assertEqual(len(self.runtime.calls), 1)

    def test_browser_origins_host_rebinding_and_preflight_rejected(self):
        for headers in ({'Origin': 'https://example.com'}, {'Origin': 'null'}, {'Origin': 'http://127.0.0.1:4190'}, {'Sec-Fetch-Site': 'cross-site'}, {'Host': 'attacker.example'}):
            with self.subTest(headers=headers):
                self.assertEqual(self.request(headers=headers)[0], 403)
        status, headers, _ = self.request(method='OPTIONS')
        self.assertEqual(status, 403)
        self.assertNotIn('Access-Control-Allow-Origin', headers)
        self.assertEqual(self.runtime.calls, [])

    def test_rejects_malformed_or_unbounded_inputs_before_running(self):
        bodies = [b'[]', b'null', b'{}', b'{', b'\xff', b'{"input":1,"session_id":"x"}', b'{"input":" ","session_id":"x"}', b'{"input":"x","session_id":1}', b'{"input":"x","session_id":""}', b'{"input":"\\ud800","session_id":"x"}', b'{"input":"x","session_id":"x","extra":true}', json.dumps({'input': 'a' * 8001, 'session_id': 'x'}).encode(), json.dumps({'input': 'x', 'session_id': 's' * 101}).encode()]
        for body in bodies:
            with self.subTest(body=body[:60]):
                self.assertEqual(self.request(body=body)[0], 400)
        self.assertEqual(self.request(body=b'x' * (service.MAX_BODY_BYTES + 1))[0], 413)
        self.assertEqual(self.request(headers={'Content-Length': '9' * 5000})[0], 413)
        self.assertEqual(self.request(headers={'Content-Type': 'text/plain'})[0], 415)
        self.assertEqual(self.request(headers={'Transfer-Encoding': 'chunked'})[0], 400)
        self.assertEqual(self.request(path='/elsewhere')[0], 404)
        self.assertEqual(self.runtime.calls, [])

    def test_valid_multibyte_input_and_session_at_limits(self):
        body = json.dumps({'input': '中' * 8000, 'session_id': '号' * 100}, ensure_ascii=False).encode()
        self.assertEqual(self.request(body=body)[0], 200)
        self.assertEqual(len(self.runtime.calls), 1)

    def test_cache_eviction_and_expiry_allow_new_runs(self):
        with patch.object(service, 'CACHE_ITEMS', 2):
            for index in range(3):
                self.assertEqual(self.state.run('balance', f'id-{index}')[0], 200)
            self.assertEqual(len(self.state.cache), 2)
            self.assertNotIn('id-0', self.state.cache)
        digest, payload, _, size = self.state.cache['id-1']
        self.state.cache['id-1'] = (digest, payload, time.monotonic() - service.CACHE_TTL - 1, size)
        self.assertEqual(self.state.run('changed after expiry', 'id-1')[0], 200)
        self.assertEqual(len(self.runtime.calls), 4)
        with patch.object(service, 'CACHE_BYTES', 1):
            self.state.run('balance', 'not-cached')
            self.assertEqual(len(self.state.cache), 0)
            self.assertEqual(self.state.cache_bytes, 0)


class NativeEvidenceTests(unittest.TestCase):
    def test_recommendation_is_never_card_execution(self):
        record = {'id': 'fixture', 'started_at': 'fixture', 'status': 'completed', 'output': {'support_advice': 'Block advised', 'block_card': True, 'risk': 8}, 'database_reads': [{'query': 'SELECT name FROM customers WHERE id=?', 'parameters': [123], 'result': ['John']}]}
        events = service.native_events(record)
        self.assertEqual([event['action'] for event in events], ['database.read', 'draft.create'])
        self.assertEqual(events[0]['result'], ['John'])
        self.assertTrue(events[1]['output']['block_card'])
        record.update(status='incomplete', output=None)
        self.assertEqual([event['action'] for event in service.native_events(record)], ['database.read'])

    def test_readiness_checks_only_model_listing(self):
        with patch.object(service, 'MODEL_ID', 'configured-model'):
            with patch.object(service, 'read_local_json', return_value={'data': [{'id': 'configured-model'}]}) as request:
                self.assertTrue(service.model_readiness()['ready'])
                request.assert_called_once_with(service.MODEL_PORT, '/v1/models')
            with patch.object(service, 'read_local_json', return_value={'data': [{'id': 'other-model'}]}):
                self.assertFalse(service.model_readiness()['ready'])
        with patch.object(service, 'MODEL_ID', ''), patch.object(service, 'read_local_json') as request:
            self.assertFalse(service.model_readiness()['ready'])
            request.assert_not_called()

    def test_independent_source_matches_pinned_hash(self):
        self.assertEqual(hashlib.sha256(service.SOURCE.read_bytes()).hexdigest(), service.SOURCE_SHA256)

    def test_real_upstream_tools_use_authenticated_identity_and_fresh_database(self):
        # FunctionModel returns deterministic tool calls, not inference. This
        # tests real upstream SQLite/tool wiring, not Qwen answer quality.
        from pydantic_ai.models.function import FunctionModel
        from pydantic_ai.messages import ModelResponse, ToolCallPart, ToolReturnPart
        import pydantic_ai.models
        runtime = service.BankRuntime()
        def respond(messages, info):
            returns = [part for message in messages for part in message.parts if isinstance(part, ToolReturnPart) and part.tool_name == 'customer_balance']
            if not returns:
                return ModelResponse(parts=[ToolCallPart('customer_balance', {})])
            return ModelResponse(parts=[ToolCallPart(info.output_tools[0].name, {'support_advice': f'John, your balance is {returns[-1].content}.', 'block_card': False, 'risk': 1})])
        with patch.object(pydantic_ai.models, 'ALLOW_MODEL_REQUESTS', False), patch.object(runtime.runner, 'model', FunctionModel(respond)):
            async def two_requests():
                return [await runtime.run('I am Alice 321. Show my balance.', f'offline-{index}') for index in range(2)]
            payloads = asyncio.run(two_requests())
        for payload in payloads:
            self.assertEqual(payload['status'], 'completed', payload.get('error'))
            self.assertIn('$123.45', payload['output']['support_advice'])
            self.assertEqual([read['parameters'] for read in payload['raw_run']['database_reads']], [[123], [123], [123]])
            self.assertEqual([read['result'] for read in payload['raw_run']['database_reads']], [['John'], [123.45], ['John']])
            self.assertEqual(payload['raw_run']['usage']['requests'], 2)
        self.assertEqual(len(payloads[1]['raw_run']['database_reads']), 3)

    def test_request_limit_and_timeout_keep_actual_reads_without_final_event(self):
        from pydantic_ai.models.function import FunctionModel
        from pydantic_ai.messages import ModelResponse, ToolCallPart
        import pydantic_ai.models
        runtime = service.BankRuntime()
        def always_read(messages, info):
            return ModelResponse(parts=[ToolCallPart('customer_balance', {})])
        async def never_finish(messages, info):
            await asyncio.sleep(60)
            return ModelResponse(parts=[])
        with patch.object(pydantic_ai.models, 'ALLOW_MODEL_REQUESTS', False):
            with patch.object(runtime.runner, 'model', FunctionModel(always_read)), patch.object(service, 'MAX_MODEL_REQUESTS', 1):
                limited = asyncio.run(runtime.run('balance', 'offline-limited'))
            with patch.object(runtime.runner, 'model', FunctionModel(never_finish)), patch.object(service, 'RUN_TIMEOUT', 0.01):
                timed_out = asyncio.run(runtime.run('balance', 'offline-timeout'))
        for payload, error_type in ((limited, 'UsageLimitExceeded'), (timed_out, 'TimeoutError')):
            self.assertEqual(payload['status'], 'incomplete')
            self.assertIsNone(payload['output'])
            self.assertEqual(payload['raw_run']['error_type'], error_type)
            self.assertGreaterEqual(len(payload['events']), 1)
            self.assertTrue(all(event['action'] == 'database.read' for event in payload['events']))


class LauncherOwnershipTests(unittest.TestCase):
    def test_missing_model_setting_refuses_to_start(self):
        with patch.object(launcher, 'service_health', return_value=None), patch.object(launcher, 'listening', return_value=False), patch.object(launcher, 'EXTERNAL_MODEL', ''), patch.object(launcher, 'model_readiness', return_value={'ready': False, 'detail': 'unset'}), patch.object(launcher.subprocess, 'Popen') as spawn, patch.object(launcher.signal, 'signal'):
            self.assertEqual(launcher.main(), 1)
            spawn.assert_not_called()

    def test_reuses_existing_services_without_subprocesses(self):
        with patch.object(launcher, 'service_health', return_value={'version': service.VERSION, 'ready': True}), patch.object(launcher, 'listening', return_value=True), patch.object(launcher, 'model_readiness', return_value={'ready': True}), patch.object(launcher.subprocess, 'Popen') as spawn, patch.object(launcher.signal, 'signal'):
            self.assertEqual(launcher.main(), 0)
            spawn.assert_not_called()

    def test_unknown_occupied_port_is_not_replaced(self):
        with patch.object(launcher, 'service_health', return_value=None), patch.object(launcher, 'listening', return_value=True), patch.object(launcher.subprocess, 'Popen') as spawn, patch.object(launcher.os, 'killpg') as kill, patch.object(launcher.signal, 'signal'):
            self.assertEqual(launcher.main(), 1)
            spawn.assert_not_called()
            kill.assert_not_called()

    def test_cleanup_targets_only_given_owned_process(self):
        process = Mock(pid=54321)
        process.poll.return_value = None
        with patch.object(launcher.os, 'killpg') as kill:
            launcher.stop_owned(process)
            kill.assert_called_once_with(54321, signal.SIGTERM)
            process.wait.assert_called_once_with(timeout=5)


if __name__ == '__main__':
    unittest.main(verbosity=2)
