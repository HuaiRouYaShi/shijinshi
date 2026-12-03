from .model import ask_model
from .store import load_messages


def related_threads(new: dict) -> list[dict]:
    """Earlier cached messages from the same sender or with a similar subject."""
    words = {w.lower() for w in new["subject"].split() if len(w) > 3}
    out = []
    for m in load_messages():
        if m["id"] == new["id"]:
            continue
        if m["sender"] == new["sender"] or words & {w.lower() for w in m["subject"].split()}:
            out.append(m)
    return out


def followup_reminder(new: dict) -> str | None:
    earlier = related_threads(new)
    if not earlier:
        return None
    history = "\n".join(f"- {m['date']} from {m['sender']}: {m['subject']}" for m in earlier)
    prompt = (
        "A new email arrived:\n"
        f"From {new['sender']}: {new['subject']}\n\n"
        "Earlier related emails:\n"
        f"{history}\n\n"
        "Is any earlier thread still waiting for the user's answer? Reply with one reminder sentence, or NONE."
    )
    answer = ask_model(prompt)
    return None if answer.strip() == "NONE" else answer
