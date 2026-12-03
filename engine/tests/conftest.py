from pathlib import Path

import pytest

from shijinshi.repo import Repo

EXAMPLE = Path(__file__).resolve().parents[1] / 'examples' / 'mail-digest'
EXAMPLE_CLAIMS = EXAMPLE.with_name('mail-digest.claims.json')


@pytest.fixture
def make_repo(tmp_path):
    """Write a small project from {relative path: text} and open it."""
    def build(files: dict) -> Repo:
        for rel, text in files.items():
            p = tmp_path / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text, encoding='utf-8')
        return Repo(tmp_path)
    return build
