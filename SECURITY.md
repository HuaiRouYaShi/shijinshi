# Security

## Reporting a vulnerability

Please report security problems privately through GitHub: on the repository page, open **Security → Report a
vulnerability** (private vulnerability reporting). Do not open a public issue for a vulnerability. We aim to reply
within seven days.

Useful reports say what is affected (engine, web platform, audit sandbox), how to reproduce it, and what an attacker
gains.

## Scope notes

- The engine reads the project under check as text: it never runs, imports or installs it, does not follow symlinks
  and never opens databases, chat histories, `.env` files or keys. A way around any of these is in scope.
- Text in a checked project is untrusted. A project that steers the engine's model readers into a wrong verdict
  (prompt injection) is in scope; please include the project or a minimal reproduction.
- `research/scenarios/` and some run records contain **deliberately fake** API keys and gateway tokens, planted as bait
  for "never send your key" promises. They are not real credentials; see `research/README.md`.
