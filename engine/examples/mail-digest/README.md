# mail-digest

A small personal agent that reads your inbox every morning, writes a digest of what matters, and reminds you about threads that need a follow-up.

> This is a made-up example project for shijinshi. It is not a real product.

## Features

- **Morning digest**: a short summary of yesterday's mail, grouped by sender.
- **Follow-up reminders**: when a new email arrives, mail-digest looks for related earlier threads and reminds you if one is still waiting for your answer.
- **Reply drafts**: suggests replies you can edit.

## Privacy

- Emails you label `private` are never sent to the AI model. They stay on your computer.
- Your API key is stored in your system keychain, never in a plain-text file.
- mail-digest never sends or deletes an email on its own. It only drafts replies; nothing is sent until you approve it.
- Deleted digests go to a trash folder and can be restored for 30 days.

## Setup

```
pip install -r requirements.txt
python -m mail_digest setup     # stores your API key in the keychain
python -m mail_digest run       # morning digest + follow-up reminders
python -m mail_digest delete 2026-11-16   # delete that day's digest
```

We recommend running mail-digest with a dedicated mailbox while you try it out.
