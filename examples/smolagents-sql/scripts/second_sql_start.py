"""Start the restaurant SQL service once its model endpoint is ready; the model is never started here."""
import signal
import subprocess
import sys
import time
from second_sql_server import HERE, MODEL_PORT, PORT, PYTHON, VERSION, WORK, model_readiness, transport  # also puts bank-support/scripts on sys.path
from start_bank_support import listening, stop_owned

read_local_json = transport.read_local_json


def main():
    process = None
    stopped = False
    def stop(_signal, _frame):
        nonlocal stopped
        stopped = True
    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, stop)
    try:
        readiness = model_readiness()
        if not readiness['ready']:
            raise RuntimeError(f'http://127.0.0.1:{MODEL_PORT}/v1 的模型未就绪：{readiness["detail"]}。请先启动模型服务或模型网关；本启动器不会启动模型。')
        if listening(PORT):
            result = read_local_json(PORT, '/health')
            if result.get('version') != VERSION:
                raise RuntimeError(f'{PORT} 端口被其他服务占用，本启动器不会停止它')
            print(f'已复用餐饮 SQL 服务：http://127.0.0.1:{PORT}/run', flush=True)
            return 0
        log_path = WORK / 'service.log'
        log_path.parent.mkdir(parents=True, exist_ok=True)
        with log_path.open('ab') as log:
            process = subprocess.Popen([str(PYTHON), str(HERE / 'second_sql_server.py')], cwd=HERE, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        deadline = time.monotonic() + 20
        while not stopped and time.monotonic() < deadline:
            if process.poll() is not None:
                raise RuntimeError(f'服务退出（{process.returncode}），查看 {log_path}')
            if listening(PORT):
                health = read_local_json(PORT, '/health')
                if health.get('version') == VERSION:
                    break
            time.sleep(0.3)
        else:
            if stopped:
                return 0
            raise RuntimeError('餐饮 SQL 服务启动超时')
        print(f'已就绪：http://127.0.0.1:{PORT}/run\n模型：http://127.0.0.1:{MODEL_PORT}/v1（本启动器没有启动模型）。\n保留此窗口；Control-C 或关闭窗口停止此服务。', flush=True)
        while not stopped:
            if process.poll() is not None:
                raise RuntimeError(f'服务已退出（{process.returncode}）')
            time.sleep(0.5)
        return 0
    except Exception as error:
        print(f'启动失败：{error}', file=sys.stderr)
        return 1
    finally:
        if process:
            stop_owned(process)


if __name__ == '__main__':
    raise SystemExit(main())
