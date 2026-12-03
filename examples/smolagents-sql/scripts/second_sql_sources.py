"""Fetch the original public example and its license at a fixed commit."""
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen

PACK = Path(__file__).resolve().parents[1]   # examples/smolagents-sql
COMMIT = '30bb1161095dbae2271e6bc3cc4c219cc3897a57'


def main():
    folder = PACK / '官方源码'
    folder.mkdir(parents=True, exist_ok=True)
    files = []
    for upstream_path, filename in [('examples/text_to_sql.py', 'text_to_sql.py'), ('LICENSE', 'LICENSE')]:
        raw = f'https://raw.githubusercontent.com/huggingface/smolagents/{COMMIT}/{upstream_path}'
        with urlopen(raw, timeout=30) as response:
            content = response.read()
        (folder / filename).write_bytes(content)
        files.append({'path': upstream_path, 'file': filename, 'url': f'https://github.com/huggingface/smolagents/blob/{COMMIT}/{upstream_path}', 'download_url': raw, 'sha256': hashlib.sha256(content).hexdigest(), 'bytes': len(content)})
    provenance = {'repository': 'https://github.com/huggingface/smolagents', 'commit': COMMIT, 'fetched_at': datetime.now(timezone.utc).isoformat(), 'license': 'Apache-2.0', 'files': files}
    (folder / 'source.json').write_text(json.dumps(provenance, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(provenance, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
