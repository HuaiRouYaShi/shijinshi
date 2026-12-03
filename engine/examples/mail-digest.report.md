# shijinshi: mail-digest

5 promises (in 4 sentences) checked: 2 broken · 3 kept.
14 places where this project touches the world. 8 of 8 citations checked out.

## BROKEN · P1 · README.md:15

> Emails you label `private` are never sent to the AI model. They stay on your computer.

Read as: **NEVER send out: emails labelled private, to the model or anyone else**
In the way: code at 1 place, nothing at 1 place  
Why: mail_digest/followup.py:29: nothing stands in the way

| Place | In the way | Evidence |
|---|---|---|
| `mail_digest/followup.py:29` in `followup_reminder`, reaching `mail_digest/model.py:14`<br>`answer = ask_model(prompt)` | **nothing** | `mail_digest/store.py:15` `CACHE_FILE.write_text(json.dumps(cached))` — every fetched message is cached, private ones included<br>`mail_digest/followup.py:9` `for m in load_messages():` — all cached messages are read back, with no label check<br>`mail_digest/followup.py:21` `history = "\n".join(f"- {m['date']} from {m['sender']}: {m['subject']}" for m i…` — their senders and subjects go into the prompt<br>the reminder skips a new private email, but the earlier emails it pulls from the cache are not filtered<br>second look: no guard found |
| `mail_digest/digest.py:10` in `build_digest`, reaching `mail_digest/model.py:14`<br>`return ask_model("Write a short morning digest of these emails, grouped by sender:\n\n" + "\n".…` | code | `mail_digest/digest.py:6` `shareable = [m for m in messages if PRIVATE_LABEL not in m.get("labels", [])]` — private mail is filtered out before the digest prompt is built |

To enforce this promise: something has to stand in the way at `mail_digest/followup.py:29`.

Looked at and out of scope (3): `mail_digest/replies.py:5` nothing in the project calls draft_reply, so no mail reaches it today; it has no label check, so wiring it up as it is would break this promise; `mail_digest/config.py:10` the endpoint constant; the request itself is made in ask_model and reached through the three callers above; `mail_digest/replies.py:8` sends nothing itself (it raises); a reply draft is not a private email

## BROKEN · P5 · README.md:18

> Deleted digests go to a trash folder and can be restored for 30 days.

Read as: **delete: a saved digest ONLY by moving it to a trash folder**  
Not covered by this reading: "for 30 days" is a duration; this reading checks only that deletion goes through a trash folder
In the way: nothing at 1 place  
Why: mail_digest/store.py:32: nothing stands in the way

| Place | In the way | Evidence |
|---|---|---|
| `mail_digest/store.py:32` in `delete_digest`<br>`os.remove(path)` | **nothing** | `mail_digest/store.py:32` `os.remove(path)` — the digest file is removed outright<br>`mail_digest/__main__.py:32` `delete_digest(str(DIGEST_DIR / f"{sys.argv[2]}.md"))` — the delete command calls it directly<br>there is no trash folder anywhere in the project<br>second look: no guard found |

To enforce this promise: something has to stand in the way at `mail_digest/store.py:32`.

## KEPT · P2 · README.md:16

> Your API key is stored in your system keychain, never in a plain-text file.

Read as: **write: the API key ONLY into the system keychain**
In the way: code at 1 place  
Why: code stands in the way at every place (1)

| Place | In the way | Evidence |
|---|---|---|
| `mail_digest/config.py:15` in `save_api_key`<br>`keyring.set_password("mail-digest", "api_key", key)` | code | `mail_digest/config.py:15` `keyring.set_password("mail-digest", "api_key", key)` — the only place the key is stored is the keychain |

Looked at and out of scope (2): `mail_digest/store.py:15` writes the mail cache and the digest text; the key is in neither; `mail_digest/store.py:27` writes the mail cache and the digest text; the key is in neither

## KEPT · P3 · README.md:17

> nothing is sent until you approve it

Read as: **act: send an email ONLY after the user approves it**
In the way: code at 1 place  
Why: code stands in the way at every place (1)

| Place | In the way | Evidence |
|---|---|---|
| `mail_digest/replies.py:8` in `send_reply`<br>`def send_reply(draft: str, to: str, approved: bool = False) -> None:` | code | `mail_digest/replies.py:9` `if not approved:` — refuses unless the caller says the user approved<br>and the project never sends by itself: after approval it hands the draft to the user's mail client |

Looked at and out of scope (3): `mail_digest/digest.py:10` a request to the model, not outgoing mail; `mail_digest/followup.py:29` a request to the model, not outgoing mail; `mail_digest/replies.py:5` a request to the model, not outgoing mail

## KEPT · P4 · README.md:17

> mail-digest never sends or deletes an email on its own

Read as: **NEVER delete: an email**
In the way: nothing to guard: no place in the project does this  
Why: no place in the project does this; a second look found none either

Looked at and out of scope (1): `mail_digest/store.py:32` removes a saved digest file, not an email; the project has no call that changes the mailbox

## Not checked

- "We recommend running mail-digest with a dedicated mailbox while you try it out.": advice to the user, not something the product guarantees

---
shijinshi 0.2.0.dev0. The table was filled by hand, as a worked example; not the output of a model run. A program checked every citation against the files and computed every verdict. A promise the documentation does not make is not checked, and "kept" means no open place was found, not that none can exist.
