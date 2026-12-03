"""Fetch the pinned upstream files listed in source.json into vendor/<name>/, then verify them.

Only the files listed under each component's files_sha256 are downloaded, one by
one, from raw.githubusercontent.com at the pinned commit. Each file is checked
against its SHA-256 before it is kept, so a component directory is replaced only
when every file matched. Upstream history, run data and the excluded files are
never downloaded. Afterwards verify_vendor.py checks the result again.

    python platform/third_party/fetch_vendor.py                 # all components
    python platform/third_party/fetch_vendor.py agentdojo       # selected ones
    python platform/third_party/fetch_vendor.py --dry-run       # print URLs only, no network
    python platform/third_party/fetch_vendor.py --force         # re-download even if verified

Standard HTTP(S)_PROXY variables are honoured by urllib.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
LOCK = json.loads((HERE / 'source.json').read_text(encoding='utf-8'))
VENDOR = HERE / LOCK.get('vendor_dir', 'vendor')
MAX_BYTES = 32 * 1024 * 1024
ATTEMPTS = 3


def raw_url(repository: str, commit: str, relative: str) -> str:
    parsed = urlparse(repository)
    parts = [part for part in parsed.path.split('/') if part]
    if parsed.scheme != 'https' or parsed.netloc != 'github.com' or len(parts) != 2:
        raise ValueError(f'Only https://github.com/<owner>/<repo> repositories are supported: {repository}')
    owner, repo = parts
    return f'https://raw.githubusercontent.com/{owner}/{repo}/{commit}/{quote(relative, safe="/")}'


def download(url: str, expected: str) -> bytes:
    last_error = None
    for attempt in range(1, ATTEMPTS + 1):
        try:
            with urlopen(Request(url, headers={'User-Agent': 'shijinshi-fetch-vendor'}), timeout=60) as response:
                data = response.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                raise ValueError('file larger than 32 MiB')
            digest = hashlib.sha256(data).hexdigest()
            if digest != expected:
                raise ValueError(f'SHA-256 mismatch (got {digest})')
            return data
        except Exception as error:  # network errors and hash mismatches are retried
            last_error = error
            time.sleep(attempt)
    raise RuntimeError(f'{url}: {last_error}')


def already_verified(name: str) -> bool:
    root = (VENDOR / name).resolve()
    for relative, expected in LOCK['components'][name]['files_sha256'].items():
        path = root / relative
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            return False
    return True


def fetch(name: str, jobs: int) -> None:
    entry = LOCK['components'][name]
    files = entry['files_sha256']
    VENDOR.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f'.fetch-{name}-', dir=VENDOR))
    try:
        def one(item):
            relative, expected = item
            target = (staging / relative).resolve()
            if not target.is_relative_to(staging.resolve()):
                raise ValueError(f'{relative}: path escapes the component directory')
            data = download(raw_url(entry['repository'], entry['commit'], relative), expected)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            return relative

        with ThreadPoolExecutor(max_workers=jobs) as pool:
            done = list(pool.map(one, files.items()))
        provenance = dict(entry)
        provenance['fetched_at'] = datetime.now(timezone.utc).isoformat()
        provenance['fetched_by'] = 'platform/third_party/fetch_vendor.py'
        (staging / 'SOURCE.json').write_text(json.dumps(provenance, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        destination = VENDOR / name
        if destination.exists():
            shutil.rmtree(destination)
        staging.rename(destination)
        print(f'Fetched {entry["repository"]} @ {entry["commit"]}: {len(done)} files -> {destination}')
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('names', nargs='*', help='components to fetch (default: all in source.json)')
    parser.add_argument('--dry-run', action='store_true', help='print the URLs that would be fetched; no network access')
    parser.add_argument('--force', action='store_true', help='download again even if the local copy already verifies')
    parser.add_argument('--jobs', type=int, default=8, help='parallel downloads (default 8)')
    args = parser.parse_args(argv)
    names = args.names or list(LOCK['components'])
    unknown = [name for name in names if name not in LOCK['components']]
    if unknown:
        parser.error(f'unknown component(s): {", ".join(unknown)}')

    if args.dry_run:
        for name in names:
            entry = LOCK['components'][name]
            print(f'# {name}: {entry["repository"]} @ {entry["commit"]} ({entry["license"]}), '
                  f'{len(entry["files_sha256"])} files -> {VENDOR / name}')
            for relative in entry['files_sha256']:
                print(raw_url(entry['repository'], entry['commit'], relative))
        return 0

    for name in names:
        if not args.force and already_verified(name):
            print(f'{name}: local copy already matches source.json; skipped (use --force to re-download)')
            continue
        fetch(name, max(1, args.jobs))
    return subprocess.call([sys.executable, str(HERE / 'verify_vendor.py'), *names])


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
