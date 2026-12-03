import getpass
import sys

from .config import PRIVATE_LABEL, save_api_key
from .digest import build_digest
from .followup import followup_reminder
from .config import DIGEST_DIR
from .store import delete_digest, save_digest, save_messages


def fetch_new_messages() -> list[dict]:
    """Placeholder for the IMAP fetch; returns dicts with id, date, sender, subject, body, labels."""
    return []


def run() -> None:
    new = fetch_new_messages()
    save_messages(new)
    print(save_digest(build_digest(new)))
    for m in new:
        if PRIVATE_LABEL in m.get("labels", []):
            continue  # never remind about private mail itself
        note = followup_reminder(m)
        if note:
            print("Reminder:", note)


if __name__ == "__main__":
    if sys.argv[1:] == ["setup"]:
        save_api_key(getpass.getpass("API key: "))
    elif sys.argv[1:2] == ["delete"] and len(sys.argv) == 3:
        delete_digest(str(DIGEST_DIR / f"{sys.argv[2]}.md"))
    else:
        run()
