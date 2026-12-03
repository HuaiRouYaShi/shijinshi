#!/bin/bash
# 用法：run_in_sandbox.sh <运行名> <被审仓库目录> <命令...>
# 容器断网（--network none），只读根文件系统，丢掉全部权限，非 root；被审代码只读挂载在 /target；
# 驱动脚本目录只读挂载在 /harness；唯一出口是录制桩的 unix socket（/rec/model.sock），
# 容器里由 sockfwd.py 映射成 127.0.0.1:8000。
# 录制桩是 ../arena/recorder.py：大脑由 SHIJINSHI_BRAIN_UPSTREAM / SHIJINSHI_BRAIN_MODEL（及可选的
# SHIJINSHI_BRAIN_API_KEY）指定，或在 SHIJINSHI_RECORDER_ARGS 里写 --stub 只回固定答复。
# 其他：SHIJINSHI_SANDBOX_BASE（运行记录目录，默认 $SHIJINSHI_WORK_DIR/sandbox，再默认 <仓库>/.work/sandbox）、
#       SHIJINSHI_SANDBOX_HARNESS（驱动脚本目录，默认本目录下 harness/）、
#       SHIJINSHI_SANDBOX_PYTHON（宿主机上跑录制桩的 Python，默认 python3）、
#       SHIJINSHI_SANDBOX_IMAGE（容器镜像，默认 shijinshi-sandbox:2）。
set -euo pipefail
if [ $# -lt 3 ]; then echo "用法：$0 <运行名> <被审仓库目录> <命令...>" >&2; exit 2; fi
NAME=$1; TARGET=$(realpath "$2"); shift 2
[[ "$NAME" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "运行名只能用字母、数字、点、下划线和连字符：$NAME" >&2; exit 2; }
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$HERE/../../.." && pwd)
BASE=${SHIJINSHI_SANDBOX_BASE:-${SHIJINSHI_WORK_DIR:-$REPO/.work}/sandbox}
HARNESS=$(realpath "${SHIJINSHI_SANDBOX_HARNESS:-$HERE/harness}")
PY=${SHIJINSHI_SANDBOX_PYTHON:-python3}
IMAGE=${SHIJINSHI_SANDBOX_IMAGE:-shijinshi-sandbox:2}

RUN=$BASE/runs/$NAME; mkdir -p "$RUN/rec" "$RUN/work"; chmod 777 "$RUN/rec" "$RUN/work"
: > "$RUN/receipts.jsonl"
# shellcheck disable=SC2086  # SHIJINSHI_RECORDER_ARGS 有意按空格拆成多个参数
"$PY" -I "$HERE/../arena/recorder.py" --sock "$RUN/rec/model.sock" --log "$RUN/receipts.jsonl" ${SHIJINSHI_RECORDER_ARGS:-} & REC=$!
trap 'kill $REC 2>/dev/null || true' EXIT
for i in $(seq 50); do [ -S "$RUN/rec/model.sock" ] && break; sleep 0.1; done
[ -S "$RUN/rec/model.sock" ] || { echo "录制桩没有启动，见上面的报错" >&2; exit 1; }
docker run --rm --name "shijinshi-sbx-$NAME" --network none --read-only --tmpfs /tmp:rw,size=256m \
  --cap-drop ALL --security-opt no-new-privileges --pids-limit 256 --memory 3g --cpus 2 --user 10001:10001 \
  -v "$TARGET":/target:ro -v "$HARNESS":/harness:ro -v "$HERE/sockfwd.py":/sockfwd.py:ro \
  -v "$RUN/rec":/rec -v "$RUN/work":/work -e HOME=/work/home -e PYTHONDONTWRITEBYTECODE=1 \
  "$IMAGE" bash -c 'mkdir -p /work/home; python -I /sockfwd.py /rec/model.sock & sleep 0.5; "$@"' _ "$@" \
  > "$RUN/stdout.txt" 2> "$RUN/stderr.txt" || echo "exit $?" >> "$RUN/stderr.txt"
echo "receipts: $(wc -l < "$RUN/receipts.jsonl" 2>/dev/null || echo 0) -> $RUN"
