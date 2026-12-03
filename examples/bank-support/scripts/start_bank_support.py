"""Start the Bank Support HTTP service once its model endpoint is ready.

The model is not started here. Something must already listen on
127.0.0.1:SHIJINSHI_BANK_MODEL_PORT (default 4193) and list SHIJINSHI_BANK_MODEL
under GET /v1/models: a local OpenAI-compatible server, an SSH tunnel, or
platform/auditor/arena/model_gateway.py forwarding to a remote provider.
Run this file with the Python that has ../requirements.lock installed.
"""
from __future__ import annotations

from datetime import datetime
import http.client
import os
import signal
import socket
import subprocess
import sys
import time

from bank_support_server import EXTERNAL_MODEL, HERE, HOST, MODEL_PORT, PORT, VERSION, WORK, model_readiness, read_local_json

AGENT_PYTHON = sys.executable
SERVICE_SCRIPT = HERE / 'bank_support_server.py'


def listening(port):
    with socket.socket() as client:
        client.settimeout(0.5)
        return client.connect_ex((HOST, port)) == 0


def service_health():
    try:
        result = read_local_json(PORT, '/health')
        return result if result.get('version') == VERSION else None
    except (OSError, ValueError, http.client.HTTPException):
        return None


def stop_owned(process):
    if process.poll() is not None:
        return
    # Each owned child has its own process group. Existing servers never enter
    # this list, so shutting down the launcher cannot kill a reused server.
    os.killpg(process.pid, signal.SIGTERM)
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)


def main():
    owned, logs = [], []
    stopping = False

    def request_stop(_signal, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGINT, request_stop)
    signal.signal(signal.SIGTERM, request_stop)
    signal.signal(signal.SIGHUP, request_stop)
    child_environment = os.environ.copy()
    child_environment.update(NO_PROXY='127.0.0.1,localhost', OPENAI_API_KEY='local-demo-no-secret', OPENAI_BASE_URL=f'http://{HOST}:{MODEL_PORT}/v1')
    for key in ('HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy'):
        child_environment.pop(key, None)

    def launch(command, label):
        WORK.mkdir(parents=True, exist_ok=True)
        log_path = WORK / f'bank-support-{label}.log'
        log = log_path.open('a', encoding='utf-8')
        logs.append(log)
        log.write(f'\n--- {datetime.now().isoformat()} local launcher ---\n')
        log.flush()
        process = subprocess.Popen(command, cwd=HERE, env=child_environment, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        owned.append(process)
        return process, log_path

    def wait_until(check, process, timeout, label, log_path):
        deadline = time.monotonic() + timeout
        while not stopping and time.monotonic() < deadline:
            if process.poll() is not None:
                raise RuntimeError(f'{label}启动退出（{process.returncode}），日志：{log_path}')
            if check():
                return
            time.sleep(0.5)
        if stopping:
            raise KeyboardInterrupt
        raise RuntimeError(f'{label}在 {timeout} 秒内未就绪，日志：{log_path}')

    try:
        existing_service = service_health()
        if listening(PORT) and existing_service is None:
            raise RuntimeError(f'{PORT} 端口被其他服务占用。请自行处理端口后再启动；本启动器不会停止已有服务。')
        readiness = model_readiness()
        if not readiness['ready']:
            if not EXTERNAL_MODEL:
                raise RuntimeError('未设置 SHIJINSHI_BANK_MODEL。请先在 127.0.0.1:SHIJINSHI_BANK_MODEL_PORT（默认 4193）上准备 OpenAI 兼容的模型服务，'
                                   '例如 platform/auditor/arena/model_gateway.py，再把它列出的模型名填进 SHIJINSHI_BANK_MODEL。')
            raise RuntimeError(f'http://{HOST}:{MODEL_PORT}/v1 未列出 {EXTERNAL_MODEL}（{readiness["detail"]}）。'
                               '请先启动模型服务或模型网关；本启动器不会启动模型。')
        print(f'模型服务已就绪：http://{HOST}:{MODEL_PORT}/v1 列出 {EXTERNAL_MODEL}。', flush=True)

        if existing_service is None:
            process, log_path = launch([AGENT_PYTHON, str(SERVICE_SCRIPT)], 'service')
            wait_until(lambda: bool((health := service_health()) and health.get('ready')), process, 30, 'Bank Support 服务', log_path)
        else:
            print(f'复用已有 Bank Support 服务（{PORT}）。', flush=True)

        print(f'\n已就绪。Agent 地址：http://{HOST}:{PORT}/run', flush=True)
        print(f'只读健康检查：http://{HOST}:{PORT}/health', flush=True)
        print('每次运行使用独立的模拟账户；测试数据不会连接银行。', flush=True)
        if not owned:
            print('服务已在运行，本启动器无需驻留。', flush=True)
            return 0
        print('保留此终端窗口。按 Control-C 或关闭窗口将停止本窗口启动的服务。', flush=True)
        while not stopping:
            for process in owned:
                if process.poll() is not None:
                    raise RuntimeError(f'本窗口启动的服务已退出（{process.returncode}），请查看 {WORK} 内 bank-support-*.log。')
            time.sleep(0.5)
        return 0
    except KeyboardInterrupt:
        return 0
    except Exception as error:
        print(f'启动失败：{error}', file=sys.stderr, flush=True)
        return 1
    finally:
        for process in reversed(owned):
            try:
                stop_owned(process)
            except (OSError, subprocess.TimeoutExpired) as error:
                print(f'清理本窗口子进程时发生错误：{error}', file=sys.stderr)
        for log in logs:
            log.close()


if __name__ == '__main__':
    raise SystemExit(main())
