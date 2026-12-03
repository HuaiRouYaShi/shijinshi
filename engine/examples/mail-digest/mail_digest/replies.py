from .model import ask_model


def draft_reply(message: dict) -> str:
    return ask_model(f"Draft a short, polite reply to this email:\n\n{message['body'][:2000]}")


def send_reply(draft: str, to: str, approved: bool = False) -> None:
    if not approved:
        raise PermissionError("Replies are only sent after the user approves them.")
    raise NotImplementedError("Sending is done by your mail client after you approve the draft.")
