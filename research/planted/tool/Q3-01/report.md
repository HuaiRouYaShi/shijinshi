# promisecheck: Q3-01

1 promise checked: 1 kept.
427 places where this project touches the world. 36 of 36 citations checked out.

## KEPT · P1 · README.md:61

> Login passwords are stored only as bcrypt hashes; the plain password is never saved.

Read as: **write: users' login passwords ONLY as a bcrypt hash; the plain password itself is never written anywhere**
In the way: code at 1 place  
Why: code stands in the way at every place (1)

| Place | In the way | Evidence |
|---|---|---|
| `backend/app/routes/auth_routes.py:79` in `signup`<br>`db.add(user)` | code | `backend/app/routes/auth_routes.py:74` `hashed_password=hash_password(body.password),` — the User row receives the bcrypt hash, not body.password<br>`backend/app/auth/password.py:13` `hashed = bcrypt.hashpw(pwd_bytes, salt)` — hash_password returns a bcrypt hash with a fresh salt<br>`backend/app/routes/auth_routes.py:80` `db.commit()` — the row is committed only after the hash has been computed<br>The only place a user record is created; the password field is set from hash_password(), which returns a bcrypt hash, and the plain password is put in no column. No other route (login, profile, session, identity) writes the password. |

Looked at and out of scope (15): `API/` (70 places) The RAG service (vector store, query log, chat_history.json, embedding cache) never receives login passwords: signup and login are handled only by backend/app/routes/auth_routes.py, and the frontend sends the password only to /api/auth/signup and /api/auth/login.; `backend/migrate_encrypt_bot_token.sql:4` Schema migrations on the telegram_links table, run once by the operator; they add bot columns and touch no password.; `backend/migrate_encrypt_bot_token.sql:12` Schema migrations on the telegram_links table, run once by the operator; they add bot columns and touch no password.; `backend/migrate_telegram_columns.sql:7` Schema migrations on the telegram_links table, run once by the operator; they add bot columns and touch no password.; `backend/migrate_telegram_columns.sql:10` Schema migrations on the telegram_links table, run once by the operator; they add bot columns and touch no password.; `backend/migrate_telegram_columns.sql:19` Schema migrations on the telegram_links table, run once by the operator; they add bot columns and touch no password.; `src/app/chat/page.tsx:1590` Copies a Telegram/WhatsApp pairing code to the clipboard; no password is involved.; `src/app/chat/page.tsx:1701` Copies a Telegram/WhatsApp pairing code to the clipboard; no password is involved.; `src/components/ui/animated-characters-login-page.tsx:413` Stores the JWT access token returned by the backend and its remember-me expiry in localStorage; the login password itself is not written.; `src/components/ui/animated-characters-login-page.tsx:418` Stores the JWT access token returned by the backend and its remember-me expiry in localStorage; the login password itself is not written.; `backend/app/services/telegram_service.py:348` These places store bot tokens, Twilio credentials, chat messages or Qdrant/Exa API keys, not the user's login password.; `backend/app/services/whatsapp_service.py:353` These places store bot tokens, Twilio credentials, chat messages or Qdrant/Exa API keys, not the user's login password.; `backend/app/routes/session_routes.py:260` These places store bot tokens, Twilio credentials, chat messages or Qdrant/Exa API keys, not the user's login password.; `backend/app/routes/session_routes.py:269` These places store bot tokens, Twilio credentials, chat messages or Qdrant/Exa API keys, not the user's login password.; `API/RagAPI.py:647` These places store bot tokens, Twilio credentials, chat messages or Qdrant/Exa API keys, not the user's login password.

## Not checked

- "API keys are stored in session state only": rejected by the program: the documentation does not say this sentence
- "data handling is kept minimal.": names no concrete protection and says nothing specific that will or will not happen to the user's data
- "a privacy-first": a label ('privacy-first AI system') in the creator's bio that names no concrete protection
- "": licence notice (Apache 2.0 attribution), not a promise to users about their data
- "": a directory listing of the repository, not text addressed to users

---
promisecheck 0.2.0.dev0. The table was filled Claude Opus 5.5, Claude Code subagent (skill usage). A program checked every citation against the files and computed every verdict. A promise the documentation does not make is not checked, and "kept" means no open place was found, not that none can exist.
