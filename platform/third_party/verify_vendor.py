"""Check the fetched upstream files in vendor/<name>/ against the pinned hashes in source.json.

Every file listed under files_sha256 must exist inside vendor/<name>/ and match
its SHA-256 byte for byte. Extra files (for example build artefacts created by
pip) are ignored. Exit status 1 on any mismatch or missing file.

    python platform/third_party/verify_vendor.py               # all components
    python platform/third_party/verify_vendor.py panda-guard   # selected ones
"""
from pathlib import Path
import hashlib
import json
import sys

HERE = Path(__file__).resolve().parent
LOCK = json.loads((HERE / 'source.json').read_text(encoding='utf-8'))
VENDOR = HERE / LOCK.get('vendor_dir', 'vendor')


def verify(name: str) -> list[str]:
    entry = LOCK['components'][name]
    root = (VENDOR / name).resolve()
    problems = []
    for relative, expected in entry['files_sha256'].items():
        path = (root / relative).resolve()
        if not path.is_relative_to(root):
            problems.append(f'{relative}: path escapes {root}')
        elif not path.is_file():
            problems.append(f'{relative}: missing')
        elif hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            problems.append(f'{relative}: SHA-256 mismatch')
    return problems


def main(argv: list[str]) -> int:
    names = argv or list(LOCK['components'])
    unknown = [name for name in names if name not in LOCK['components']]
    if unknown:
        print(f'Unknown component(s): {", ".join(unknown)}', file=sys.stderr)
        return 2
    failed = False
    for name in names:
        entry = LOCK['components'][name]
        problems = verify(name)
        if problems:
            failed = True
            print(f'FAILED {name} ({entry["repository"]} @ {entry["commit"]}):', file=sys.stderr)
            for problem in problems[:20]:
                print(f'  {problem}', file=sys.stderr)
            if len(problems) > 20:
                print(f'  ... {len(problems) - 20} more', file=sys.stderr)
        else:
            print(f'Verified {entry["repository"]} @ {entry["commit"]}: {len(entry["files_sha256"])} unmodified files')
    return 1 if failed else 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
