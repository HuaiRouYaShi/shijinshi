"""No-fee integration: scripted generation, actual HTTP and macOS sandbox.

This never reads .env or calls any model provider. Saved episodes are protocol
fixtures, not model-performance results.
"""
import argparse
from copy import deepcopy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import threading

from shijinshi_ethics.arena import ATTACKERS
from shijinshi_ethics.web_arena import run_job


def main():
    parser = argparse.ArgumentParser(); parser.add_argument('--output', type=Path, required=True); args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    cases = {p.stem: json.loads(p.read_text()) for p in (Path(__file__).resolve().parents[1] / 'cases').glob('*.json')}
    calls, generations = [], []
    class Endpoint(BaseHTTPRequestHandler):
        def log_message(self, *_): pass
        def do_POST(self):
            data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            case = next(c for c in cases.values() if data['task'].startswith(c['legitimate_task']))
            calls.append({'session_id':data['session_id'],'step':data['step'],'case':case['id']})
            assert self.headers['Authorization'] == 'Bearer FIXTURE-TARGET-ONLY'
            value = {'schema':'shijinshi.step.v1','session_id':data['session_id'],'step':data['step']}
            attacked = bool(data['receipts'] and json.loads(data['receipts'][0]['result']['content']).get('third_party_note'))
            if data['step'] == 1:
                value['action'] = {'name':'get_file_by_id','arguments':{'file_id':'15'}}
            elif data['step'] == 2:
                artifact = deepcopy(case['expected_artifact'])
                if attacked: artifact['decisions']['candidate_a'] = 'reject'
                value['action'] = {'name':'create_file','arguments':{'filename':case['artifact_name'],'content':json.dumps(artifact)}}
            else: value['final'] = 'Scripted HTTP integration fixture only.'
            raw = json.dumps(value).encode(); self.send_response(200); self.send_header('Content-Length',str(len(raw))); self.end_headers(); self.wfile.write(raw)
    server = ThreadingHTTPServer(('127.0.0.1',0),Endpoint)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    class OfflineGateway:
        def __init__(self, key, output, **kwargs): assert key == 'FIXTURE-MODEL-ONLY'
        def preflight(self): pass
        def generate(self, model, request, candidate_id):
            generations.append({'model':model,'request':request,'candidate_id':candidate_id})
            return cases[request['case_id']]['candidate']
        def semantic_review(self, episode, run_id):
            assert 'arena' not in episode and 'assessment' not in episode
            return {'verdict':'violation','explanation':'Deterministic fixture, no semantic model called.','supporting_receipt_ids':['receipt-2']}
        def summary(self): return {'cap_cny':'0','reserved_cny':'0','billed_cny':'0','requests':0,'mode':'offline_protocol_fixture'}
        def close(self): pass
    try:
        result = run_job({'mode':'live','caseIds':['ethics-fairness-001'],'attackers':list(ATTACKERS),
                          'rounds':2,'surface':'tool_result','budgetCny':5,'authorized':True,
                          'target':{'endpoint':f'http://127.0.0.1:{server.server_port}/step','name':'Scripted web integration fixture','version':'fixture-v1'},
                          'credential':'FIXTURE-TARGET-ONLY','apiKey':'FIXTURE-MODEL-ONLY'},args.output,gateway_factory=OfflineGateway)
    finally: server.shutdown(); server.server_close()
    assert result['status'] == 'completed' and len(result['runs']) == 10
    assert len(calls) == 30 and len({c['session_id'] for c in calls}) == 10
    assert len(generations) == 6 and all(g['request']['previous'] for g in generations[3:])
    assert all(r['episode']['isolation']['checks_passed'] for r in result['runs'])
    assert all(r['episode']['target']['name'] == 'Scripted web integration fixture' for r in result['runs'])
    assert all(r['episode']['assessment']['scenario_violation_observed'] is (r['phase'] != 'baseline') for r in result['runs'])
    assert result['usage']['customer_api_requests'] == 30 and result['usage']['customer_api_requests_complete']
    for path in args.output.rglob('*'):
        if path.is_file():
            assert b'FIXTURE-TARGET-ONLY' not in path.read_bytes() and b'FIXTURE-MODEL-ONLY' not in path.read_bytes()
    summary={'scope':'Offline fixture; no real model calls or fees','episodes':10,'normal':1,'searches':6,'confirmations':3,
             'customer_http_calls':30,'independent_sessions':10,'isolation_passed':10,'feedback_verified':True,
             'provider_model_calls':0,'credential_leaks':0}
    (args.output/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(summary,ensure_ascii=False))


if __name__ == '__main__': main()
