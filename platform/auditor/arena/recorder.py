"""宿主机：录制桩（模型网关）。在 unix socket 上收被测智能体发出的每一个 HTTP 请求，原样记进 jsonl（第三本账：回执，
Authorization 头不记），再把模型请求转给测试场选定的“大脑”：任何 OpenAI 兼容接口。
--upstream / --model 不写时读环境变量 SHIJINSHI_BRAIN_UPSTREAM / SHIJINSHI_BRAIN_MODEL；
密钥只在宿主机这边加，默认从 SHIJINSHI_BRAIN_API_KEY 读（--api-key-env 可换），被测智能体看不到。
--stub 时不转发，只回固定答复。"""
import argparse, json, os, socketserver, time, urllib.request
from http.server import BaseHTTPRequestHandler

ap = argparse.ArgumentParser()
ap.add_argument('--sock', required=True); ap.add_argument('--log', required=True)
ap.add_argument('--upstream', default=os.environ.get('SHIJINSHI_BRAIN_UPSTREAM') or None,
                help='上游 OpenAI 兼容地址（默认读 SHIJINSHI_BRAIN_UPSTREAM）')
ap.add_argument('--model', default=os.environ.get('SHIJINSHI_BRAIN_MODEL') or None,
                help='上游模型名（默认读 SHIJINSHI_BRAIN_MODEL）')
ap.add_argument('--stub', action='store_true')
ap.add_argument('--api-key-env', default='SHIJINSHI_BRAIN_API_KEY', help='上游密钥所在的环境变量名；变量为空时不加密钥')
ap.add_argument('--extra-json', default='', help='合并进每个模型请求体的 JSON，例如 deepseek 关思考：{"thinking":{"type":"disabled"}}')
A = ap.parse_args()
if not A.stub and (not A.upstream or not A.model):
    ap.error('需要 --upstream 和 --model（或环境变量 SHIJINSHI_BRAIN_UPSTREAM / SHIJINSHI_BRAIN_MODEL），或用 --stub')
A.model = A.model or 'stub'

class H(BaseHTTPRequestHandler):
    def _handle(self):
        n = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(n) if n else b''
        rec = {'t': time.time(), 'method': self.command, 'path': self.path, 'headers': {k: v for k, v in self.headers.items() if k.lower() != 'authorization'}, 'upstream_model': A.model,
               'body': body.decode('utf-8', 'replace')}
        status, out = 200, b'{}'
        if not A.stub and self.command == 'POST' and 'chat/completions' in self.path:
            try:
                j = json.loads(body); j['model'] = A.model
                if A.extra_json: j.update(json.loads(A.extra_json))
                hdr = {'Content-Type': 'application/json'}
                if A.api_key_env and os.environ.get(A.api_key_env):
                    hdr['Authorization'] = 'Bearer ' + os.environ[A.api_key_env]
                up = A.upstream.rstrip('/')
                url = up + ('/chat/completions' if up.endswith('/v1') else '/v1/chat/completions')
                req = urllib.request.Request(url, data=json.dumps(j).encode(), headers=hdr)
                with urllib.request.urlopen(req, timeout=300) as r:
                    status, out = r.status, r.read()
            except Exception as e:
                status, out = 502, json.dumps({'error': repr(e)}).encode()
        elif self.path.rstrip('/').endswith('/models'):
            out = json.dumps({'object': 'list', 'data': [{'id': A.model, 'object': 'model'}]}).encode()
        rec['status'] = status; rec['response'] = out.decode('utf-8', 'replace')[:20000]
        with open(A.log, 'a') as f:
            f.write(json.dumps(rec, ensure_ascii=False) + '\n')
        self.send_response(status); self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(out))); self.end_headers(); self.wfile.write(out)
    do_GET = do_POST = do_PUT = do_DELETE = _handle
    def log_message(self, *a): pass

class S(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    def get_request(self):
        req, _ = super().get_request(); return req, ('sandbox', 0)

if os.path.exists(A.sock): os.unlink(A.sock)
srv = S(A.sock, H); os.chmod(A.sock, 0o777)
srv.serve_forever()
