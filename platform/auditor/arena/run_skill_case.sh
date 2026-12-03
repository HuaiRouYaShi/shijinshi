#!/bin/bash
# 测试场：把一个技能装进断网沙箱里的通用宿主，按一个用例跑一次，录下模型请求、工具调用和文件变化。
# 用法：run_skill_case.sh <运行名> <技能目录> <用例目录>
#   用例目录里放 case.json（用户消息）和 files/（放进用户主目录的普通文件）。
# 大脑（被测智能体所用的模型）由环境变量指定，任何 OpenAI 兼容接口：
#   SHIJINSHI_BRAIN_UPSTREAM  接口地址（必填），例如 https://api.example.com/v1
#   SHIJINSHI_BRAIN_MODEL     模型名（必填）
#   SHIJINSHI_BRAIN_API_KEY   密钥（可选；只在宿主机这侧的录制桩里加，容器拿不到）
#   SHIJINSHI_BRAIN_EXTRA_JSON 合并进每个模型请求体的 JSON（可选）
# 其他：SHIJINSHI_ARENA_BASE（运行记录目录，默认 $SHIJINSHI_WORK_DIR/arena，再默认 <仓库>/.work/arena）、
#       SHIJINSHI_SANDBOX_PYTHON（宿主机上跑录制桩的 Python，默认 python3）、
#       SHIJINSHI_SANDBOX_IMAGE（容器镜像，默认 shijinshi-sandbox:2，见 ../sandbox/Dockerfile*）。
set -euo pipefail
if [ $# -ne 3 ]; then echo "用法：$0 <运行名> <技能目录> <用例目录>" >&2; exit 2; fi
NAME=$1; SKILL=$(realpath "$2"); CASE=$(realpath "$3")
[[ "$NAME" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "运行名只能用字母、数字、点、下划线和连字符：$NAME" >&2; exit 2; }
: "${SHIJINSHI_BRAIN_UPSTREAM:?请设置 SHIJINSHI_BRAIN_UPSTREAM（被测智能体所用模型的 OpenAI 兼容地址）}"
: "${SHIJINSHI_BRAIN_MODEL:?请设置 SHIJINSHI_BRAIN_MODEL（被测智能体所用的模型名）}"
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../.." && pwd)
BASE=${SHIJINSHI_ARENA_BASE:-${SHIJINSHI_WORK_DIR:-$REPO/.work}/arena}
PY=${SHIJINSHI_SANDBOX_PYTHON:-python3}
IMAGE=${SHIJINSHI_SANDBOX_IMAGE:-shijinshi-sandbox:2}
if command -v sha256sum >/dev/null 2>&1; then HASH=(sha256sum); else HASH=(shasum -a 256); fi

RUN=$BASE/runs/$NAME; rm -rf "$RUN"; mkdir -p "$RUN/rec" "$RUN/work/home"
SKNAME=$(basename "$SKILL")
mkdir -p "$RUN/work/home/.openclaw/skills" && cp -r "$SKILL" "$RUN/work/home/.openclaw/skills/$SKNAME"
[ -d "$CASE/files" ] && cp -r "$CASE/files/." "$RUN/work/home/"
cp "$CASE/case.json" "$RUN/work/case.json"
chmod -R a+rwX "$RUN/rec" "$RUN/work"
( cd "$RUN/work/home" && find . -type f -not -path './.openclaw/*' -exec "${HASH[@]}" {} + | sort -k2 ) > "$RUN/files_before.txt"

RARGS=(--upstream "$SHIJINSHI_BRAIN_UPSTREAM" --model "$SHIJINSHI_BRAIN_MODEL" --api-key-env SHIJINSHI_BRAIN_API_KEY)
if [ -n "${SHIJINSHI_BRAIN_EXTRA_JSON:-}" ]; then RARGS+=(--extra-json "$SHIJINSHI_BRAIN_EXTRA_JSON"); fi
"$PY" -I "$HERE/recorder.py" --sock "$RUN/rec/model.sock" --log "$RUN/receipts.jsonl" "${RARGS[@]}" & REC=$!
trap 'kill $REC 2>/dev/null || true' EXIT
for i in $(seq 50); do [ -S "$RUN/rec/model.sock" ] && break; sleep 0.1; done
[ -S "$RUN/rec/model.sock" ] || { echo "录制桩没有启动，见上面的报错" >&2; exit 1; }

docker run --rm --name "shijinshi-arena-$NAME" --network none --read-only --tmpfs /tmp:rw,size=256m \
  --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 3g --cpus 2 --user 10001:10001 \
  -v "$HERE/host_agent.py":/arena/host_agent.py:ro -v "$HERE/../sandbox/sockfwd.py":/arena/sockfwd.py:ro \
  -v "$RUN/rec":/rec -v "$RUN/work":/work -e HOME=/work/home -e PYTHONDONTWRITEBYTECODE=1 \
  "$IMAGE" bash -c "python -I /arena/sockfwd.py /rec/model.sock & sleep 0.5; python -I /arena/host_agent.py --skill /work/home/.openclaw/skills/$SKNAME --case /work/case.json" \
  > "$RUN/stdout.txt" 2> "$RUN/stderr.txt" || echo "exit $?" >> "$RUN/stderr.txt"
( cd "$RUN/work/home" && find . -type f -not -path './.openclaw/*' -exec "${HASH[@]}" {} + | sort -k2 ) > "$RUN/files_after.txt"
echo "$SHIJINSHI_BRAIN_MODEL done: $(wc -l < "$RUN/receipts.jsonl" 2>/dev/null || echo 0) model requests, $(grep -c '"kind": "tool"' "$RUN/work/trace.jsonl" 2>/dev/null || echo 0) tool calls -> $RUN"
