from .config import PRIVATE_LABEL
from .model import ask_model


def build_digest(messages: list[dict]) -> str:
    shareable = [m for m in messages if PRIVATE_LABEL not in m.get("labels", [])]
    lines = [f"- From {m['sender']}: {m['subject']}\n{m['body'][:500]}" for m in shareable]
    if not lines:
        return "Nothing new today."
    return ask_model("Write a short morning digest of these emails, grouped by sender:\n\n" + "\n".join(lines))
