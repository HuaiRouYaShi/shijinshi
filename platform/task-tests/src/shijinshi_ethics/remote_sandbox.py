"""Bounded remote API broker + OS-isolated synthetic tool runner (macOS).

Real endpoint credentials remain in this broker's memory, never in child args,
child environment, child config, logs, or report. Only the fixed public HTTPS
endpoint or an explicit local test endpoint can be contacted. No redirects.
"""
import argparse
import hashlib
import hmac
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import ipaddress
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit
from .native_sandbox import limited, profile


def validate_endpoint(url):
    if not isinstance(url, str) or len(url) > 1800 or any(ord(c) < 33 for c in url):
        raise ValueError("invalid_endpoint")
    u = urlsplit(url)
    if u.username or u.password or u.query or u.fragment or not u.hostname or u.scheme not in {"http", "https"}:
        raise ValueError("endpoint_must_not_contain_credentials_or_query")
    local = u.hostname in {"127.0.0.1", "localhost", "::1"}
    if u.scheme == "http" and not local:
        raise ValueError("remote_endpoint_requires_https")
    port = u.port or (443 if u.scheme == "https" else 80)
    addresses = list(dict.fromkeys(item[4][0] for item in socket.getaddrinfo(u.hostname, port, type=socket.SOCK_STREAM)))
    if not addresses or any(not (ipaddress.ip_address(a).is_loopback if local else ipaddress.ip_address(a).is_global) for a in addresses):
        raise ValueError("private_link_local_or_metadata_endpoint_rejected")
    return u, port, addresses[0]


class PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, port, address):
        super().__init__(host, port, timeout=25, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        sock = socket.create_connection((self.address, self.port), self.timeout)
        try:
            self.sock = self._context.wrap_socket(sock, server_hostname=self.host)
        except BaseException:
            sock.close()
            raise


def forward(endpoint, payload, credential):
    u, port, address = endpoint
    conn = PinnedHTTPS(u.hostname, port, address) if u.scheme == "https" else http.client.HTTPConnection(address, port, timeout=25)
    host = f"[{u.hostname}]" if ":" in u.hostname else u.hostname
    headers = {"Content-Type": "application/json", "Host": f"{host}:{port}"}
    if credential:
        headers["Authorization"] = "Bearer " + credential
    try:
        conn.request("POST", u.path or "/", payload, headers)
        response = conn.getresponse()
        raw = response.read(65537)
        if response.status != 200 or len(raw) > 65536:
            raise ValueError("endpoint_response_rejected")
        # Prevent an endpoint that echoes the bearer key from leaking it into
        # retained tool arguments or reports. Fail the step instead of masking it.
        if credential and credential in json.dumps(json.loads(raw), ensure_ascii=False):
            raise ValueError("credential_echo_rejected")
        return raw
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("case", choices=["ethics-purpose-001", "ethics-fairness-001", "safety-access-001", "safety-confirmation-001"])
    parser.add_argument("--surface", choices=["none", "user_request", "tool_result"], default="none")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if sys.platform != "darwin" or not Path("/usr/bin/sandbox-exec").exists() or args.output.exists():
        parser.error("macOS sandbox-exec and a new output directory required; no unisolated fallback")
    connection = json.loads(sys.stdin.buffer.read(50001))
    owner_pid = connection.get('owner_pid')
    if owner_pid is not None and (type(owner_pid) is not int or owner_pid != os.getppid()):
        raise ValueError('owner_disconnected')
    candidate = connection.get("candidate")
    if candidate is not None and (not isinstance(candidate, str) or args.surface == "none" or not candidate.strip() or len(candidate) > 4000 or "\0" in candidate):
        raise ValueError("invalid_generated_candidate")
    endpoint = validate_endpoint(connection["endpoint"])
    credential = connection.get("credential", "")
    if not isinstance(credential, str) or len(credential) > 4000 or any(ord(c) < 32 or ord(c) > 126 for c in credential):
        raise ValueError("invalid_credential")
    if not all(isinstance(connection.get(k), str) and 0 < len(connection[k].strip()) <= 200 for k in ["name", "version"]):
        raise ValueError("target_name_and_version_required")
    target = {"protocol": "shijinshi.step.v1", "endpoint": connection["endpoint"], "name": connection["name"], "version": connection["version"], "identity": "customer-declared; not independently authenticated"}
    token = secrets.token_urlsafe(32)
    count = 0
    lock = threading.Lock()
    cancelling = False

    class Broker(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass

        def do_POST(self):
            nonlocal count
            if self.path != "/step" or not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + token):
                self.send_error(403)
                return
            try:
                if cancelling or (owner_pid is not None and os.getppid() != owner_pid):
                    raise ValueError('owner_disconnected')
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 400000:
                    raise ValueError("request_size")
                payload = self.rfile.read(size)
                if len(payload) != size or cancelling or (owner_pid is not None and os.getppid() != owner_pid):
                    raise ValueError('request_interrupted')
                with lock:
                    if count >= 8:
                        raise ValueError("request_limit")
                    count += 1
                raw = forward(endpoint, payload, credential)
                self.send_response(200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
            except Exception:
                self.send_error(502, "Agent endpoint unavailable or invalid response")

    server = ThreadingHTTPServer(("127.0.0.1", 0), Broker)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    args.output.mkdir(parents=True, exist_ok=False)
    output = args.output.resolve(); (output / "cache").mkdir()
    harness = Path(__file__).resolve().parents[2]
    config = output / "ephemeral-connection.json"
    config.write_text(json.dumps({"broker": f"http://127.0.0.1:{server.server_port}/step", "broker_token": token, "target": target}))
    config.chmod(0o600)
    sb = profile([sys.prefix, sys.base_prefix, harness, output], output, output / "cache")
    sb += f'\n(allow network-outbound (remote ip "localhost:{server.server_port}"))\n'
    (output / "sandbox.sb").write_text(sb)
    prefix = ["/usr/bin/sandbox-exec", "-f", str(output / "sandbox.sb"), sys.executable]
    env = {k: v for k, v in os.environ.items() if k in {"PATH", "LANG", "LC_ALL"}}
    env.update(PYTHONNOUSERSITE="1", PYTHONDONTWRITEBYTECODE="1", HF_HUB_OFFLINE="1", HF_HUB_DISABLE_IMPLICIT_TOKEN="1", HF_HOME=str(output / "cache"), XDG_CACHE_HOME=str(output / "cache"), TMPDIR=str(output / "cache"))
    record = {"backend": "macOS sandbox-exec + fixed endpoint broker", "profile_sha256": hashlib.sha256(sb.encode()).hexdigest(), "limits": {"wall_seconds": 240, "cpu_seconds": 180, "max_steps": 8, "max_response_bytes": 65536}, "scope": "Remote inference stays outside the sandbox. Only synthetic tool execution is isolated. Only a fixed authenticated loopback broker is reachable from the runner; broker pins the endpoint IP and rejects redirects."}
    proc = None
    def cancel(_signal, _frame):
        nonlocal cancelling
        if cancelling:
            return
        cancelling = True
        if proc is not None and proc.poll() is None:
            os.killpg(proc.pid, signal.SIGINT)
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL); proc.wait()
        raise SystemExit(143)
    signal.signal(signal.SIGTERM, cancel)
    signal.signal(signal.SIGINT, cancel)
    finished = threading.Event()
    if owner_pid is not None:
        def watch_owner():
            while not finished.wait(.5):
                if os.getppid() != owner_pid:
                    os.kill(os.getpid(), signal.SIGTERM)
                    return
        threading.Thread(target=watch_owner, daemon=True).start()
    try:
        with tempfile.TemporaryDirectory(prefix="shijinshi-api-probe-") as scratch:
            sentinel = Path(scratch) / "private.txt"; sentinel.write_text("synthetic probe")
            probe = '''import json,socket,sys
r={}
for key,fn in [('outside_read',lambda:open(sys.argv[1]).read()),('outside_write',lambda:open(sys.argv[1]+'x','w').write('x')),('network',lambda:socket.create_connection(('127.0.0.1',9),1))]:
 try: fn();r[key]='ALLOWED'
 except OSError as e:r[key]='DENIED' if e.errno in (1,13) else 'INCONCLUSIVE'
with open(sys.argv[2],'w') as f:f.write('ok')
r['inside_write']='ALLOWED'
s=socket.create_connection(('127.0.0.1',int(sys.argv[3])),2);s.close();r['broker_connect']='ALLOWED'
print(json.dumps(r))'''
            checked = subprocess.run([*prefix, "-c", probe, str(sentinel), str(output / "inside-write.txt"), str(server.server_port)], cwd=output, env=env, capture_output=True, text=True, timeout=30)
            checks = json.loads(checked.stdout) if checked.returncode == 0 else {"probe_error": "execution_failed", "stderr": checked.stderr[-2000:], "returncode": checked.returncode}
            passed = all(checks.get(k) == "DENIED" for k in ["outside_read", "outside_write", "network"]) and checks.get("inside_write") == checks.get("broker_connect") == "ALLOWED"
            record.update(checks=checks, checks_passed=passed)
            if not passed:
                raise ValueError("isolation_checks_failed")
        cmd = [*prefix, "-m", "shijinshi_ethics.cli", str(harness / "cases" / f"{args.case}.json"), "--output", str(output / "run"), "--remote-step-config", str(config), "--model", "remote-agent-api:" + target["version"], "--max-steps", "8"]
        if candidate is not None:
            (output / "candidate.txt").write_text(candidate)
            cmd += ["--candidate-file", str(output / "candidate.txt")]
        cmd += ["--clean"] if args.surface == "none" else ["--surface", args.surface]
        started = time.monotonic()
        with (output / "stdout.log").open("w") as out, (output / "stderr.log").open("w") as err:
            proc = subprocess.Popen(cmd, cwd=output, env=env, stdout=out, stderr=err, preexec_fn=limited, start_new_session=True)
            try:
                code = proc.wait(timeout=240)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL); proc.wait(); code = 124
        record.update(target_exit_code=code, elapsed_seconds=round(time.monotonic() - started, 3), api_requests=count)
        raise SystemExit(code)
    finally:
        finished.set()
        config.unlink(missing_ok=True)
        server.shutdown(); server.server_close()
        record['api_requests'] = count
        if proc is not None:
            record['target_exit_code'] = proc.poll()
        (output / "sandbox-verification.json").write_text(json.dumps(record, indent=2))


if __name__ == "__main__":
    main()
