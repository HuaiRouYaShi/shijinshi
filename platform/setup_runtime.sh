#!/bin/bash
# 建立平台的 Python 运行环境：伦理与安全任务测试（platform/task-tests）和 PDF 导出所需的依赖。
# 不调用任何模型 API，不需要任何密钥；首次运行需要联网下载依赖和固定提交的第三方源码。
#
#   bash platform/setup_runtime.sh
#
# 环境变量：
#   SHIJINSHI_RUNTIME_DIR   运行环境目录，默认 <仓库>/.work/runtime；虚拟环境在其中的 venv/
#   SHIJINSHI_SETUP_PYTHON  用来建虚拟环境的 Python 3.12，默认 python3.12
set -euo pipefail
PLATFORM="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$PLATFORM/.." && pwd)"
RUNTIME="${SHIJINSHI_RUNTIME_DIR:-$REPO/.work/runtime}"
SETUP_PYTHON="${SHIJINSHI_SETUP_PYTHON:-python3.12}"
TASKS="$PLATFORM/task-tests"
THIRD="$PLATFORM/third_party"

"$SETUP_PYTHON" -c 'import sys; assert sys.version_info[:2] == (3, 12), "Use Python 3.12 (set SHIJINSHI_SETUP_PYTHON)"'
mkdir -p "$RUNTIME"
[[ -x "$RUNTIME/venv/bin/python" ]] || "$SETUP_PYTHON" -m venv "$RUNTIME/venv"
PY="$RUNTIME/venv/bin/python"
PIP=("$PY" -m pip)

"${PIP[@]}" install -r "$TASKS/requirements-core.lock"
"${PIP[@]}" install reportlab==4.4.4 pypdf==6.0.0 defusedxml==0.7.1

# 固定提交的 PandaGuard 与 AgentDojo：缺失时按 source.json 取回，然后逐文件核对，再不解析依赖地安装。
if [[ ! -d "$THIRD/vendor/panda-guard" || ! -d "$THIRD/vendor/agentdojo" ]]; then
  "$PY" "$THIRD/fetch_vendor.py" panda-guard agentdojo
fi
"$PY" "$THIRD/verify_vendor.py" panda-guard agentdojo
"${PIP[@]}" install --no-deps "$THIRD/vendor/panda-guard" "$THIRD/vendor/agentdojo"
"${PIP[@]}" install --no-deps -e "$TASKS"

(cd "$TASKS" && "$PY" -m pytest -q)
echo "Runtime ready: $PY"
