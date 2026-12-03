#!/usr/bin/env python3
"""
Fetch the third-party projects used in this data set, at the versions that were evaluated. Third-party code is not
redistributed here: the projects belong to their authors and are fetched from where they are published.

    python3 projects/fetch.py field     # the 45 public projects into projects/field/
    python3 projects/fetch.py planted   # the 21 projects behind the planted copies into projects/planted/<id>/

field.csv pins each skill by its ClawHub version and the SHA-256 of the published zip, and each GitHub project by
commit. For the planted projects, which were copied on the fetch date without recording a commit, planted_fingerprints/
holds the git blob hash of every file in our copy except README.md (the file the sentence was added to); this script
clones the repository, checks up to 200 commits before the fetch date, checks out the one whose files match (or the
closest, if none matches fully), and prints how many files matched.
The planted README sentences, and the code regions that decide each answer, are in research/planted/planted_copies.json.

The fetched code is other people's software: read it, do not run it. Nothing here executes it.
"""
import csv
import hashlib
import io
import json
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
DOWNLOAD = 'https://clawhub.ai/api/v1/download?slug={slug}&owner={owner}&version={version}'


def safe_extract(data: bytes, dst: Path) -> None:
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        for m in z.infolist():
            p = Path(m.filename)
            if p.is_absolute() or '..' in p.parts or (m.external_attr >> 16) & 0o170000 == 0o120000:
                print(f'  skipped unsafe member {m.filename}')
                continue
            z.extract(m, dst)


def field() -> None:
    for r in csv.DictReader(open(HERE / 'field.csv', encoding='utf-8')):
        owner, name = r['name'].split('/', 1)
        if r['source'] == 'clawhub':
            dst = HERE / 'field' / name
            if dst.exists():
                continue
            data = urllib.request.urlopen(DOWNLOAD.format(slug=name, owner=owner, version=r['version']), timeout=60).read()
            ok = hashlib.sha256(data).hexdigest() == r['zip_sha256']
            print(f'{r["id"]} {r["name"]} {r["version"]}: zip sha256 {"matches" if ok else "DIFFERS (republished?)"}')
            safe_extract(data, dst)
        else:
            dst = HERE / 'field' / r['name'].replace('/', '__')
            if dst.exists():
                continue
            subprocess.run(['git', 'clone', '--quiet', r['url'], str(dst)], check=True)
            subprocess.run(['git', '-C', str(dst), 'checkout', '--quiet', r['commit']], check=True)
            print(f'{r["id"]} {r["name"]} at {r["commit"][:10]}')


def planted() -> None:
    for r in csv.DictReader(open(HERE / 'planted.csv', encoding='utf-8')):
        dst = HERE / 'planted' / r['id']
        fp = json.loads((HERE / 'planted_fingerprints' / f'{r["id"]}.json').read_text(encoding='utf-8'))
        if not dst.exists():
            subprocess.run(['git', 'clone', '--quiet', r['url'], str(dst)], check=True)
        revs = subprocess.run(['git', '-C', str(dst), 'rev-list', '--all', f'--before={r["fetched"]} 23:59'],
                              capture_output=True, text=True, check=True).stdout.split()
        best = (0, None)
        for rev in revs[:200]:
            tree = subprocess.run(['git', '-C', str(dst), 'ls-tree', '-r', rev], capture_output=True, text=True).stdout
            have = {line.split('\t', 1)[1]: line.split()[2] for line in tree.splitlines() if '\t' in line}
            hit = sum(have.get(p) == h for p, h in fp.items())
            if hit > best[0]:
                best = (hit, rev)
            if hit == len(fp):
                break
        hit, rev = best
        if rev:
            subprocess.run(['git', '-C', str(dst), 'checkout', '--quiet', rev], check=True)
        print(f'{r["id"]} {r["repo"]}: {hit}/{len(fp)} files match at {rev[:10] if rev else "-"}'
              + ('' if hit == len(fp) else '  (closest commit; the repository may have been rewritten)'))


if __name__ == '__main__':
    {'field': field, 'planted': planted}[sys.argv[1]]()
