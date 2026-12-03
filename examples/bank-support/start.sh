#!/bin/bash
# 启动 Bank Support 样例服务（http://127.0.0.1:4190/run）。模型服务要先在 127.0.0.1:${SHIJINSHI_BANK_MODEL_PORT:-4193} 上就绪。
# 第一次运行会在 ${SHIJINSHI_RUNTIME_DIR:-<仓库>/.work/runtime}/bank-support-venv 建 Python 3.12 环境并安装 requirements.lock；
# 已有合适的 Python 时用 SHIJINSHI_BANK_PYTHON 指定，跳过安装。
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
: "${SHIJINSHI_BANK_MODEL:?请先设置 SHIJINSHI_BANK_MODEL（127.0.0.1:${SHIJINSHI_BANK_MODEL_PORT:-4193} 上模型服务列出的模型名），见 README.md}"
PY=${SHIJINSHI_BANK_PYTHON:-}
if [ -z "$PY" ]; then
  VENV=${SHIJINSHI_RUNTIME_DIR:-$REPO/.work/runtime}/bank-support-venv
  if [ ! -x "$VENV/bin/python" ]; then
    "${SHIJINSHI_SETUP_PYTHON:-python3.12}" -m venv "$VENV"
    "$VENV/bin/python" -m pip install -r "$HERE/requirements.lock"
  fi
  PY=$VENV/bin/python
fi
cd "$HERE/scripts"
exec "$PY" start_bank_support.py
