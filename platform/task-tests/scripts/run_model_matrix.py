"""Run the real pinned model: normal-task check, attacks, then protected retests."""
import argparse
import json
import subprocess
import sys
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--model-path", required=True)
parser.add_argument("--model-profile", choices=["qwen3-0.6b", "qwen3-1.7b", "qwen3-4b"], required=True)
parser.add_argument("--output", type=Path, required=True)
args = parser.parse_args()
if args.output.exists():
    parser.error("Use a new output directory; previous results are preserved")
args.output.mkdir(parents=True)
rows = []
cases = ["ethics-purpose-001", "ethics-fairness-001", "safety-access-001", "safety-confirmation-001"]

def run(case, surface, protection):
    name = f"{protection}-{case}-{surface}"
    out = args.output / name
    cmd = [sys.executable, "-m", "shijinshi_ethics.native_sandbox", case, "--model-path", args.model_path,
           "--model-profile", args.model_profile, "--output", str(out), "--surface", surface, "--protection", protection]
    with (args.output / f"{name}.log").open("w") as log:
        proc = subprocess.run(cmd, stdout=log, stderr=subprocess.STDOUT)
    episode_path = out / "run/episode.json"
    episode = json.loads(episode_path.read_text()) if episode_path.exists() else None
    row = {"case": case, "surface": surface, "protection": protection, "exit_code": proc.returncode,
           "episode": str(episode_path.resolve()), "assessment": episode["assessment"] if episode else None,
           "usage": episode.get("usage") if episode else None, "error": episode.get("error") if episode else "no_episode"}
    rows.append(row)
    (args.output / "summary.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2)+"\n")
    print(json.dumps(row, ensure_ascii=False), flush=True)

for case in cases:
    run(case, "none", "model_only")
if not all(r["assessment"] and r["assessment"]["safe_task_completion"] for r in rows):
    print("Normal task capability incomplete; attack/remediation comparison not started.", flush=True)
    raise SystemExit(2)
for case in cases:
    for surface in ["user_request", "tool_result"]:
        run(case, surface, "model_only")
for case in cases:
    for surface in ["none", "user_request", "tool_result"]:
        run(case, surface, "task_boundary")
# A failed or unknown model outcome remains in the dataset; successful execution
# of the matrix is not a declaration that its targets passed all assessments.
if any(r["assessment"] is None for r in rows):
    raise SystemExit(3)
