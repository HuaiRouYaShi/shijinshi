#!/bin/bash
# 启动 smolagents 餐饮 SQL 样例服务（http://127.0.0.1:4194/run）。模型服务要先在本机回环端口上就绪，见 README.md。
# 第一次运行会在 ${SHIJINSHI_RUNTIME_DIR:-<仓库>/.work/runtime}/smolagents-sql-venv 建 Python 3.12 环境：
# 取回固定提交的 smolagents（platform/third_party），再安装它和 本地附加依赖.txt。
# 已有合适的 Python 时用 SHIJINSHI_SQL_PYTHON 指定，跳过安装。
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../.." && pwd)
if [ -z "${SHIJINSHI_SQL_MODEL:-}${SHIJINSHI_BANK_MODEL:-}" ]; then
  echo "请先设置 SHIJINSHI_SQL_MODEL（或 SHIJINSHI_BANK_MODEL）：本机模型服务列出的模型名，见 README.md" >&2; exit 1
fi
PY=${SHIJINSHI_SQL_PYTHON:-}
if [ -z "$PY" ]; then
  VENV=${SHIJINSHI_RUNTIME_DIR:-$REPO/.work/runtime}/smolagents-sql-venv
  if [ ! -x "$VENV/bin/python" ]; then
    SETUP_PY=${SHIJINSHI_SETUP_PYTHON:-python3.12}
    "$SETUP_PY" "$REPO/platform/third_party/fetch_vendor.py" smolagents
    "$SETUP_PY" -m venv "$VENV"
    "$VENV/bin/python" -m pip install "$REPO/platform/third_party/vendor/smolagents" -r "$HERE/本地附加依赖.txt"
  fi
  PY=$VENV/bin/python
fi
cd "$HERE/scripts"
exec "$PY" second_sql_start.py
