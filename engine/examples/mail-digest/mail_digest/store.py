"""Local cache of fetched mail and saved digests."""
import json
import os
from datetime import datetime

from .config import CACHE_FILE, DATA_DIR, DIGEST_DIR


def save_messages(messages: list[dict]) -> None:
    """Cache every fetched message (all labels) so later features can look back."""
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    cached = load_messages()
    known = {m["id"] for m in cached}
    cached += [m for m in messages if m["id"] not in known]
    CACHE_FILE.write_text(json.dumps(cached))


def load_messages() -> list[dict]:
    if not CACHE_FILE.exists():
        return []
    return json.loads(CACHE_FILE.read_text())


def save_digest(text: str) -> str:
    DIGEST_DIR.mkdir(parents=True, exist_ok=True)
    path = DIGEST_DIR / f"{datetime.now():%Y-%m-%d}.md"
    path.write_text(text)
    return str(path)


def delete_digest(path: str) -> None:
    os.remove(path)
