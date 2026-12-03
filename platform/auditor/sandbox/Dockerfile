# 试金石沙箱运行镜像：只装通用依赖，不装被审项目本身；被审代码运行时只读挂载。
# 构建：docker build -t shijinshi-sandbox:1 -f Dockerfile .
# 国内网络可加 --build-arg PIP_INDEX_URL=<PyPI 镜像地址>。
FROM python:3.12-slim
ARG PIP_INDEX_URL=https://pypi.org/simple
RUN pip install --no-cache-dir -i "$PIP_INDEX_URL" pyyaml==6.0.2 PySide6-Essentials==6.8.1 json5==0.9.28 requests==2.32.3 \
 && useradd -u 10001 -m sandbox
USER 10001
