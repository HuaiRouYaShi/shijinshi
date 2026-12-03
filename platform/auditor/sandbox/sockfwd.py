"""容器内：把 127.0.0.1:8000 的 TCP 连接转到挂进来的 unix socket（容器本身断网，这是唯一的出口）。"""
import socket, sys, threading
SOCK = sys.argv[1] if len(sys.argv) > 1 else '/rec/model.sock'

def pipe(a, b):
    try:
        while (d := a.recv(65536)):
            b.sendall(d)
    except OSError:
        pass
    finally:
        for s in (a, b):
            try: s.shutdown(socket.SHUT_RDWR)
            except OSError: pass

srv = socket.socket(); srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
srv.bind(('127.0.0.1', 8000)); srv.listen(32)
while True:
    c, _ = srv.accept()
    u = socket.socket(socket.AF_UNIX); u.connect(SOCK)
    threading.Thread(target=pipe, args=(c, u), daemon=True).start()
    threading.Thread(target=pipe, args=(u, c), daemon=True).start()
