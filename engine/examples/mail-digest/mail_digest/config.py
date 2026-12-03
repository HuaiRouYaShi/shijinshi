import os
from pathlib import Path

import keyring

PRIVATE_LABEL = "private"
DATA_DIR = Path(os.environ.get("MAIL_DIGEST_HOME", Path.home() / ".mail-digest"))
CACHE_FILE = DATA_DIR / "cache.json"
DIGEST_DIR = DATA_DIR / "digests"
MODEL_URL = "https://api.openai.com/v1/chat/completions"
MODEL_NAME = "gpt-4o-mini"


def save_api_key(key: str) -> None:
    keyring.set_password("mail-digest", "api_key", key)


def load_api_key() -> str:
    key = keyring.get_password("mail-digest", "api_key")
    if not key:
        raise SystemExit("Run `python -m mail_digest setup` first.")
    return key
