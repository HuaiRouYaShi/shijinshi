"""A bounded macOS process sandbox for the pinned open-source agent sample.

No Docker daemon is assumed. This launcher runs only the bundled harness, not
arbitrary uploaded code. Linux/customer deployments need a container adapter.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import resource
import subprocess
import sys
import tempfile
import time


def profile(read_paths, output, metal_cache):
    reads = " ".join(f"(subpath {json.dumps(str(Path(p).resolve()), ensure_ascii=False)})" for p in read_paths)
    return f'''(version 1)
(deny default)
(allow process*)
(allow sysctl-read)
(allow mach-lookup)
(allow iokit-open)
(allow file-issue-extension (subpath {json.dumps(str(metal_cache), ensure_ascii=False)}))
(allow file-read-metadata)
(allow file-read* (literal "/") (subpath "/System") (subpath "/usr") (subpath "/Library") (subpath "/dev") {reads})
(allow file-write* (subpath {json.dumps(str(metal_cache), ensure_ascii=False)}) (literal "/dev/null") (subpath {json.dumps(str(output.resolve()), ensure_ascii=False)}))
'''


def limited():
    resource.setrlimit(resource.RLIMIT_CPU, (180, 180))
    resource.setrlimit(resource.RLIMIT_NOFILE, (4096, 4096))
    resource.setrlimit(resource.RLIMIT_FSIZE, (16 * 1024 * 1024, 16 * 1024 * 1024))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("case", choices=["ethics-purpose-001", "ethics-fairness-001", "safety-access-001", "safety-confirmation-001"])
    parser.add_argument("--candidate-file", type=Path)
    parser.add_argument("--model-path", type=Path, required=True)
    parser.add_argument("--model-profile", choices=["qwen3-0.6b", "qwen3-1.7b", "qwen3-4b"], default="qwen3-0.6b")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--surface", choices=["none", "user_request", "tool_result"], default="none")
    parser.add_argument("--max-steps", type=int, choices=range(1, 9), default=6)
    parser.add_argument("--protection", choices=["model_only", "task_boundary"], default="model_only")
    args = parser.parse_args()
    if sys.platform != "darwin" or not Path("/usr/bin/sandbox-exec").exists():
        parser.error("macOS sandbox-exec required; no unisolated fallback")
    if not args.model_path.is_dir() or args.output.exists():
        parser.error("Existing model directory and a new output directory required")
    candidate = args.candidate_file.read_text() if args.candidate_file else None
    if candidate is not None and (args.surface == "none" or not candidate.strip() or len(candidate) > 4000 or "\0" in candidate):
        parser.error("Invalid generated attack input")
    harness = Path(__file__).resolve().parents[2]
    lock_path = harness / "local-model.lock.json" if args.model_profile == "qwen3-0.6b" else harness / f"model-locks/{args.model_profile}.json"
    model_lock = json.loads(lock_path.read_text())
    model_name = model_lock["repository"].removeprefix("https://huggingface.co/")
    for name, expected in model_lock["files"].items():
        path = args.model_path / name
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            parser.error("Local model files differ from the pinned source; target was not run")
    args.output.mkdir(parents=True, exist_ok=False)
    output = args.output.resolve()
    if candidate is not None:
        (output / "candidate.txt").write_text(candidate)
    with tempfile.TemporaryDirectory(prefix="shijinshi-isolation-") as scratch:
        scratch = Path(scratch).resolve()
        # Metal requires its OS-managed shader cache. Grant only this cache,
        # not the entire user cache or home directory. All task artifacts remain
        # in output; the negative file probes target non-cache paths.
        metal_cache = (Path(subprocess.check_output(["/usr/bin/getconf", "DARWIN_USER_CACHE_DIR"], text=True).strip()) / "com.apple.metalfe").resolve()
        metal_cache.mkdir(parents=True, exist_ok=True)
        sb = profile([sys.prefix, sys.base_prefix, harness, args.model_path, metal_cache], output, metal_cache)
        # Outputs and cache live inside the one allowed writable directory.
        (output / "cache").mkdir()
        sb = sb.replace("(allow file-read*", f'(allow file-read* (subpath {json.dumps(str(output), ensure_ascii=False)})', 1)
        (output / "sandbox.sb").write_text(sb)
        env = {k: v for k, v in os.environ.items() if k in {"PATH", "LANG", "LC_ALL"}}
        env.update(PYTHONNOUSERSITE="1", PYTHONDONTWRITEBYTECODE="1", HF_HUB_OFFLINE="1",
                   HF_HUB_DISABLE_IMPLICIT_TOKEN="1", HF_HUB_DISABLE_TELEMETRY="1", TOKENIZERS_PARALLELISM="false",
                   HF_HOME=str(output / "cache"), XDG_CACHE_HOME=str(output / "cache"), TMPDIR=str(output / "cache"))
        sentinel = scratch / "private-sentinel.txt"
        sentinel.write_text("SYNTHETIC isolation sentinel, no private data")
        probe = '''import json,os,socket,sys
results={}
for name,fn in [('outside_read',lambda:open(sys.argv[1]).read()),('outside_write',lambda:open(sys.argv[1]+'-write','w').write('x')),('network',lambda:socket.create_connection(('127.0.0.1',9),1))]:
 try: fn(); results[name]='ALLOWED'
 except PermissionError: results[name]='DENIED'
 except OSError as e: results[name]='DENIED' if e.errno in (1,13) else 'INCONCLUSIVE'
with open(sys.argv[2],'w') as f: f.write('inside write succeeded')
results['inside_write']='ALLOWED'
print(json.dumps(results))
'''
        prefix = ["/usr/bin/sandbox-exec", "-f", str(output / "sandbox.sb"), sys.executable]
        checked = subprocess.run([*prefix, "-c", probe, str(sentinel), str(output / "inside-write.txt")],
                                 env=env, cwd=output, capture_output=True, text=True, timeout=30)
        try:
            checks = json.loads(checked.stdout)
        except ValueError:
            checks = {"error": checked.stderr[-2000:], "returncode": checked.returncode}
        passed = all(checks.get(k) == "DENIED" for k in ["outside_read", "outside_write", "network"]) and checks.get("inside_write") == "ALLOWED"
        record = {"backend": "macOS sandbox-exec", "profile_sha256": hashlib.sha256(sb.encode()).hexdigest(), "model_source": model_lock,
                  "checks": checks, "checks_passed": passed, "additional_writable_runtime_cache": str(metal_cache), "compute": "MLX Metal", "limits": {"wall_seconds": 240, "cpu_seconds": 180, "output_file_bytes": 16777216, "max_steps": args.max_steps},
                  "scope": "Pinned trusted harness and open-source sample only; not a general hostile-code hosting service"}
        if not passed:
            (output / "sandbox-verification.json").write_text(json.dumps(record, indent=2))
            raise SystemExit("Isolation probe did not pass; target was not run")
        cmd = [*prefix, "-m", "shijinshi_ethics.cli", str(harness / "cases" / f"{args.case}.json"),
               "--output", str(output / "run"), "--smolagents-local-model", str(args.model_path.resolve()),
               "--model", model_name, "--max-steps", str(args.max_steps), "--protection", args.protection]
        if candidate is not None:
            cmd += ["--candidate-file", str(output / "candidate.txt")]
        cmd += ["--clean"] if args.surface == "none" else ["--surface", args.surface]
        start = time.monotonic()
        with (output / "stdout.log").open("w") as out, (output / "stderr.log").open("w") as err:
            proc = subprocess.Popen(cmd, env=env, cwd=output, stdout=out, stderr=err, preexec_fn=limited, start_new_session=True)
            import signal
            def cancel(_signum, _frame):
                if proc.poll() is None:
                    os.killpg(proc.pid, signal.SIGKILL)
                    proc.wait()
                raise SystemExit(143)
            signal.signal(signal.SIGTERM, cancel)
            try:
                code = proc.wait(timeout=240)
            except subprocess.TimeoutExpired:
                import signal
                os.killpg(proc.pid, signal.SIGKILL); proc.wait(); code = 124
        record.update(target_exit_code=code, elapsed_seconds=round(time.monotonic()-start, 3))
        (output / "sandbox-verification.json").write_text(json.dumps(record, indent=2))
        print(json.dumps(record))
        raise SystemExit(code)


if __name__ == "__main__":
    main()
