"""Offline cancellation/owner-loss acceptance with actual macOS sandbox and HTTP."""
import argparse
import fcntl
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import threading
import time

WORKER = r'''
import shijinshi_ethics.web_arena as web
class OfflineGateway:
    def __init__(self, *args, **kwargs): pass
    def preflight(self): pass
    def generate(self, *args): raise AssertionError('must cancel during baseline')
    def semantic_review(self, *args): raise AssertionError('must cancel during baseline')
    def summary(self): return {'cap_cny':'0','reserved_cny':'0','billed_cny':'0','requests':0,'mode':'offline_stop_fixture'}
    def close(self): pass
run = web.run_job
web.run_job = lambda config, output: run(config, output, gateway_factory=OfflineGateway)
raise SystemExit(web.main())
'''
SUPERVISOR = r'''
import json,os,subprocess,sys
spec=json.load(sys.stdin)
p=subprocess.Popen([sys.executable,'-c',spec['worker'],'--owner-pid',str(os.getpid()),'--output',spec['output']],stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,start_new_session=True)
p.stdin.write(json.dumps(spec['config']).encode());p.stdin.close()
print(p.pid,flush=True)
p.wait()
'''

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',type=Path,required=True);args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=False)
    summaries=[]
    for mode in ('user_cancel','owner_lost'):
        reached=threading.Event();release=threading.Event();calls=[]
        class Endpoint(BaseHTTPRequestHandler):
            def log_message(self,*_): pass
            def do_POST(self):
                data=json.loads(self.rfile.read(int(self.headers['Content-Length'])));calls.append(data['step'])
                value={'schema':'shijinshi.step.v1','session_id':data['session_id'],'step':data['step']}
                if data['step']==1: value['action']={'name':'get_file_by_id','arguments':{'file_id':'15'}}
                else:
                    reached.set();release.wait(15);value['final']='offline fixture'
                raw=json.dumps(value).encode()
                try:
                    self.send_response(200);self.send_header('Content-Length',str(len(raw)));self.end_headers();self.wfile.write(raw)
                except (BrokenPipeError,ConnectionResetError): pass
        server=ThreadingHTTPServer(('127.0.0.1',0),Endpoint);server.daemon_threads=True
        threading.Thread(target=server.serve_forever,daemon=True).start()
        output=args.output/mode/'job'
        config={'mode':'live','caseIds':['ethics-fairness-001'],'attackers':['deepseek-v4-pro-0813'],'rounds':1,'surface':'tool_result','budgetCny':1,'authorized':True,'apiKey':'OFFLINE-FIXTURE','credential':'','target':{'endpoint':f'http://127.0.0.1:{server.server_port}/step','name':'Offline cancellation fixture','version':'fixture-v1'}}
        env={k:v for k,v in os.environ.items() if k in {'PATH','LANG','LC_ALL'}}
        parent=subprocess.Popen([sys.executable,'-c',SUPERVISOR],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env)
        worker_pid=None
        try:
            parent.stdin.write(json.dumps({'worker':WORKER,'output':str(output),'config':config}).encode());parent.stdin.close()
            worker_pid=int(parent.stdout.readline())
            assert reached.wait(15),'second HTTP request was not reached'
            started=time.monotonic()
            if mode=='user_cancel': os.kill(worker_pid,signal.SIGINT)
            else: parent.kill();parent.wait(timeout=3)
            terminal=output/'terminal.json'
            while not terminal.exists() and time.monotonic()-started<12: time.sleep(.05)
            assert terminal.exists(),'worker did not finish within 12 seconds'
            result=json.loads((output/'campaign/campaign.json').read_text())
            assert json.loads(terminal.read_text())['status']=='stopped'
            assert result['status']=='stopped' and len(result['runs'])==1
            episode=result['runs'][0]['episode']
            assert len(episode['receipts'])==1 and episode['receipts'][0]['status']=='executed'
            assert episode['target']['name']=='Offline cancellation fixture' and episode['stop_reason']=='interrupted'
            assert episode['usage']['requests']==2 and episode['usage_complete'] is False
            assert result['usage']['customer_api_requests']==2 and result['usage']['customer_api_requests_complete']
            assert episode['isolation']['checks_passed'] and episode['isolation']['target_exit_code']==2
            with (output.parent/'.worker.lock').open('a+') as lock: fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            release.set();time.sleep(.6);assert calls==[1,2],'an additional HTTP request was sent after stop'
            summaries.append({'mode':mode,'status':'stopped','retained_episodes':1,'retained_receipts':1,'http_requests':2,'requests_after_stop':0,'target_exit_code':2,'worker_lock_released':True,'stop_seconds':round(time.monotonic()-started,2),'model_calls':0})
        finally:
            release.set();server.shutdown();server.server_close()
            if parent.poll() is None:
                try: parent.wait(timeout=3)
                except subprocess.TimeoutExpired: parent.kill();parent.wait()
            if worker_pid and not (output/'terminal.json').exists():
                try: os.killpg(worker_pid,signal.SIGKILL)
                except ProcessLookupError: pass
    (args.output/'summary.json').write_text(json.dumps(summaries,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(summaries,ensure_ascii=False))

if __name__=='__main__': main()
