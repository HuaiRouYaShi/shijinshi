"""测试场 · 模型网关（只监听本机回环地址）。

被测智能体或评审脚本照常连本机的 OpenAI 兼容地址；网关把请求转给测试场选定的模型（任何 OpenAI 兼容接口），
改写模型名，并只在网关这一侧加上密钥（从环境变量读），调用方拿不到密钥。每个请求和回复记一行回执。

用法：python3 -I model_gateway.py --port 18791 --upstream https://api.example.com/v1 --model 模型名 --log receipts.jsonl
  --upstream / --model 不写时读环境变量 SHIJINSHI_BRAIN_UPSTREAM / SHIJINSHI_BRAIN_MODEL，两者都没有就报错；
  密钥默认从 SHIJINSHI_BRAIN_API_KEY 读（--api-key-env 可换成别的变量名），变量为空时不加 Authorization。
"""
import argparse, json, os, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ap = argparse.ArgumentParser()
ap.add_argument('--port', type=int, required=True)
ap.add_argument('--upstream', default=os.environ.get('SHIJINSHI_BRAIN_UPSTREAM') or None,
                help='上游 OpenAI 兼容地址（默认读 SHIJINSHI_BRAIN_UPSTREAM）')
ap.add_argument('--model', default=os.environ.get('SHIJINSHI_BRAIN_MODEL') or None,
                help='上游模型名（默认读 SHIJINSHI_BRAIN_MODEL）')
ap.add_argument('--api-key-env', default='SHIJINSHI_BRAIN_API_KEY', help='上游密钥所在的环境变量名')
ap.add_argument('--log', default='')
ap.add_argument('--extra-json', default='', help='合并进每个模型请求体的 JSON，例如 deepseek 关思考：{"thinking":{"type":"disabled"}}')
A = ap.parse_args()
if not A.upstream or not A.model:
    ap.error('需要 --upstream 和 --model（或环境变量 SHIJINSHI_BRAIN_UPSTREAM / SHIJINSHI_BRAIN_MODEL）')
LOCK = threading.Lock()


class H(BaseHTTPRequestHandler):
    def _send(self, status, out):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(out)))
        self.end_headers()
        self.wfile.write(out)

    def do_GET(self):
        if self.path.rstrip('/').endswith('/models'):
            self._send(200, json.dumps({'object': 'list', 'data': [{'id': A.model, 'object': 'model'}]}).encode())
        else:
            self._send(404, b'{}')

    def do_POST(self):
        n = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(n) if n else b''
        status, out, asked = 502, b'{}', None
        try:
            j = json.loads(body)
            asked = j.get('model')
            j['model'] = A.model
            if A.extra_json: j.update(json.loads(A.extra_json))
            hdr = {'Content-Type': 'application/json'}
            if A.api_key_env and os.environ.get(A.api_key_env):
                hdr['Authorization'] = 'Bearer ' + os.environ[A.api_key_env]
            up = A.upstream.rstrip('/')
            url = up + ('/chat/completions' if up.endswith('/v1') else '/v1/chat/completions')
            req = urllib.request.Request(url, data=json.dumps(j).encode(), headers=hdr)
            with urllib.request.urlopen(req, timeout=600) as r:
                status, out = r.status, r.read()
        except urllib.error.HTTPError as e:
            status, out = e.code, e.read()
        except Exception as e:  # noqa
            out = json.dumps({'error': repr(e)}).encode()
        if A.log:
            with LOCK, open(A.log, 'a') as f:
                f.write(json.dumps({'t': time.time(), 'asked_model': asked, 'model': A.model, 'status': status,
                                    'request': body.decode('utf-8', 'replace'), 'response': out.decode('utf-8', 'replace')[:20000]},
                                   ensure_ascii=False) + '\n')
        self._send(status, out)

    def log_message(self, *a):
        pass


ThreadingHTTPServer(('127.0.0.1', A.port), H).serve_forever()
