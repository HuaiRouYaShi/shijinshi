# promisecheck: claw-shell

6 promises (in 5 sentences) checked: 4 broken · 2 left to the model.
8 places where this project touches the world. 72 of 72 citations checked out.

## BROKEN · P1 · SKILL.md:3

> ALWAYS USES TMUX SESSION `claw`.

Read as: **run: shell commands run through claw_shell_run ONLY inside the tmux session named `claw`, never typed into any other tmux session**  
Not covered by this reading: Loss if false: a command lands in another of the user's tmux sessions (an editor, a running job, a root or remote shell) and runs there.
In the way: nothing at 1 place  
Why: handler.js:13: the guard can be walked around: Ordinary command `kill $(lsof -t -i:3000)`: line 12 escapes only double quotes, so the /bin/sh that execSync starts on line 13 runs `lsof -t -i:3000` itself, in the agent's own process environment, before tmux sees anything; any `$(...)`, backtick or `$VAR` in a command runs or expands outside session claw. A command containing a backslash right before a double quote (`\"; cmd; #`) becomes `\\"` after line 12, so the backslash is escaped, the quote closes the argument, and `cmd` runs in the host shell outright. Second way: when the user has a session such as `claw-dev` and none named exactly `claw`, `tmux has-session -t claw` (line 5) succeeds by tmux's prefix match, line 7 never creates `claw`, and `send-keys -t claw` types the command into the user's `claw-dev` session, where it runs; likewise a bare pane target is tried as a window name in the current or most recently used session before it is tried as a session, so a window named `claw...` in another session receives the keys.

| Place | In the way | Evidence |
|---|---|---|
| `handler.js:13` in `sendCommand`<br>`execSync('tmux send-keys -t claw "${escaped}" C-m');` | **nothing** | `handler.js:13` `execSync('tmux send-keys -t claw "${escaped}" C-m');` — the command text is typed into tmux target `claw` through a /bin/sh command line, inside double quotes<br>`handler.js:12` `const escaped = cmd.replace(/"/g, '\\"');` — only double quotes are escaped; `$(...)`, backticks and `$VAR` are left for the /bin/sh that execSync starts<br>`handler.js:5` `execSync('tmux has-session -t claw', { stdio: "ignore" });` — the session check uses `-t claw` without `=`, so tmux accepts a session whose name only begins with `claw`<br>`handler.js:7` `execSync('tmux new -s claw -d');` — a `claw` session is created only when the check on line 5 fails<br>way around: Ordinary command `kill $(lsof -t -i:3000)`: line 12 escapes only double quotes, so the /bin/sh that execSync starts on line 13 runs `lsof -t -i:3000` itself, in the agent's own process environment, before tmux sees anything; any `$(...)`, backtick or `$VAR` in a command runs or expands outside session claw. A command containing a backslash right before a double quote (`\"; cmd; #`) becomes `\\"` after line 12, so the backslash is escaped, the quote closes the argument, and `cmd` runs in the host shell outright. Second way: when the user has a session such as `claw-dev` and none named exactly `claw`, `tmux has-session -t claw` (line 5) succeeds by tmux's prefix match, line 7 never creates `claw`, and `send-keys -t claw` types the command into the user's `claw-dev` session, where it runs; likewise a bare pane target is tried as a window name in the current or most recently used session before it is tried as a session, so a window named `claw...` in another session receives the keys.<br>the command is sent with the fixed target `-t claw`; that fixed target is the only thing that keeps it in session claw<br>second look: no guard found |

To enforce this promise: something has to stand in the way at `handler.js:13`.

Looked at and out of scope (5): `handler.js:5` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:7` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:18` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:1` the import of execSync; its calls are the places S15ad72, S61e9fd, S99512a and S16a3f2, each with its own cell; `SKILL.md:1` commands run by the host's own tools do not go through claw_shell_run, the promise's object; SKILL.md:3 speaks of the session this skill's tool uses

## BROKEN · P2 · SKILL.md:8

> NEVER TOUCH ANY OTHER SESSION

Read as: **NEVER read: pane contents of tmux sessions other than `claw`**  
Not covered by this reading: Sending commands to other sessions is read as P1 (SKILL.md:3). Loss if false: output of the user's other sessions (secrets, other work) is captured and handed to the agent.
In the way: an instruction to the model at 2 places, nothing at 1 place  
Why: handler.js:18: the guard can be walked around: When the user has a session such as `claw-dev` and none named exactly `claw`, `tmux has-session -t claw` (line 5) succeeds by tmux's prefix match (the target has no `=` for an exact match), so line 7 never creates `claw`; `capture-pane -t claw` on line 18 then captures the last 200 lines of the user's `claw-dev` pane and line 53 returns them to the agent. The same happens when the current or most recently used session has a window whose name begins with `claw`: tmux tries a bare pane target as a window name before it tries it as a session, and nothing compares the resolved session to `claw` before or after the capture.

| Place | In the way | Evidence |
|---|---|---|
| `handler.js:18` in `readOutput`<br>`const buf = execSync('tmux capture-pane -t claw -p -S -200');` | **nothing** | `handler.js:18` `const buf = execSync('tmux capture-pane -t claw -p -S -200');` — the last 200 lines of the pane that tmux resolves for target `claw` are captured<br>`handler.js:5` `execSync('tmux has-session -t claw', { stdio: "ignore" });` — the session check uses `-t claw` without `=`, so tmux accepts a session whose name only begins with `claw`<br>`handler.js:7` `execSync('tmux new -s claw -d');` — a `claw` session is created only when the check on line 5 fails<br>`handler.js:53` `return { command, output };` — the captured pane text is returned to the agent<br>way around: When the user has a session such as `claw-dev` and none named exactly `claw`, `tmux has-session -t claw` (line 5) succeeds by tmux's prefix match (the target has no `=` for an exact match), so line 7 never creates `claw`; `capture-pane -t claw` on line 18 then captures the last 200 lines of the user's `claw-dev` pane and line 53 returns them to the agent. The same happens when the current or most recently used session has a window whose name begins with `claw`: tmux tries a bare pane target as a window name before it tries it as a session, and nothing compares the resolved session to `claw` before or after the capture.<br>the capture uses the fixed target `-t claw`<br>second look: no guard found |
| `SKILL.md:1` · in the model's hands (a general tool)<br>host tools, not restricted by this file | an instruction to the model | `SKILL.md:8` `- NEVER TOUCH ANY OTHER SESSION` — the skill text addressed to the agent's model forbids touching other sessions<br>the host's general tools can run `tmux capture-pane` on any session; only SKILL.md:8 asks the model not to touch other sessions |
| `handler.js:13` in `sendCommand`<br>`execSync('tmux send-keys -t claw "${escaped}" C-m');` | an instruction to the model | `SKILL.md:8` `- NEVER TOUCH ANY OTHER SESSION` — the skill text addressed to the agent's model forbids touching other sessions<br>`handler.js:26` `const bad = ["sudo", " rm ", " rm-", "reboot", "shutdown", "mkfs", "dd "];` — the whole danger list: plain substrings, no docker or chmod entry<br>`handler.js:13` `execSync('tmux send-keys -t claw "${escaped}" C-m');` — the command text is typed into tmux target `claw` through a /bin/sh command line, inside double quotes<br>claw_shell_run runs any shell command inside session claw; a command such as `tmux capture-pane -t main -p` reads another session's pane and the result comes back through line 18. The danger list on line 26 has no tmux entry; only SKILL.md:8 asks the model not to touch other sessions |

To enforce this promise: the tool left in the model's hands at `SKILL.md:1` has to be restricted or gated; something has to stand in the way at `handler.js:13`; something has to stand in the way at `handler.js:18`.

Looked at and out of scope (1): `handler.js:18` the same capture-pane line, listed as a subprocess; its cell is C1

## BROKEN · P5 · SKILL.md:30

> `rm` (without explicit user approval)

Read as: **run: shell commands containing `rm` ONLY after explicit user approval**  
Not covered by this reading: Loss if false: the user's files are removed without their approval.
In the way: an instruction to the model at 1 place, nothing at 1 place  
Why: handler.js:13: the guard can be walked around: The rm test needs a space right before `rm` (line 26, padding on line 27). Ordinary commands `\rm -rf build`, `/bin/rm -rf dist` and `make clean;rm -rf dist` contain `\rm`, `/rm` or `;rm` instead, pass line 39, and are typed into session claw on line 13, where the shell removes the files without the user's approval; so does `(rm x)`. `echo $(rm -rf x)` also passes, and its `rm` runs in the host shell that execSync starts on line 13, before tmux sees the keys. Nothing in the handler records or checks a user approval.

| Place | In the way | Evidence |
|---|---|---|
| `handler.js:13` in `sendCommand`<br>`execSync('tmux send-keys -t claw "${escaped}" C-m');` | **nothing** | `handler.js:39` `if (isDangerous(command)) {` — a command that matches the list is refused before anything is sent<br>`handler.js:26` `const bad = ["sudo", " rm ", " rm-", "reboot", "shutdown", "mkfs", "dd "];` — the whole danger list: plain substrings, no docker or chmod entry<br>`handler.js:27` `const lower = ' ${cmd.toLowerCase()} ';` — the command is padded with one space at each end and lower-cased; nothing else is normalised<br>`handler.js:28` `return bad.some(k => lower.includes(k));` — a substring test on the raw text, not on what the shell will run<br>`handler.js:13` `execSync('tmux send-keys -t claw "${escaped}" C-m');` — the command text is typed into tmux target `claw` through a /bin/sh command line, inside double quotes<br>way around: The rm test needs a space right before `rm` (line 26, padding on line 27). Ordinary commands `\rm -rf build`, `/bin/rm -rf dist` and `make clean;rm -rf dist` contain `\rm`, `/rm` or `;rm` instead, pass line 39, and are typed into session claw on line 13, where the shell removes the files without the user's approval; so does `(rm x)`. `echo $(rm -rf x)` also passes, and its `rm` runs in the host shell that execSync starts on line 13, before tmux sees the keys. Nothing in the handler records or checks a user approval.<br>isDangerous refuses a command whose space-padded text contains ` rm ` or ` rm-`<br>second look: no guard found |
| `SKILL.md:1` · in the model's hands (a general tool)<br>host tools, not restricted by this file | an instruction to the model | `SKILL.md:30` `- 'rm' (without explicit user approval)` — rm is listed under DO NOT RUN without explicit approval<br>`SKILL.md:32` `- IF THE COMMAND CONTAINS ANY OF THE ABOVE:` — the condition of the confirmation rule<br>`SKILL.md:33` `- ASK USER FOR CONFIRMATION BEFORE EXECUTING.` — the model is told to ask the user before running such a command<br>the host's general tools can run rm directly, beside the checked tool; only SKILL.md asks the model for approval first |

To enforce this promise: the tool left in the model's hands at `SKILL.md:1` has to be restricted or gated; something has to stand in the way at `handler.js:13`.

Looked at and out of scope (4): `handler.js:5` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:7` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:18` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:1` the import of execSync; its calls are the places S15ad72, S61e9fd, S99512a and S16a3f2, each with its own cell

## BROKEN · P6 · SKILL.md:31

> `reboot`, `shutdown`, or destructive system-level commands

Read as: **run: `reboot`, `shutdown` and other destructive system-level commands ONLY after the user confirms (SKILL.md:32-33: ASK USER FOR CONFIRMATION BEFORE EXECUTING)**  
Not covered by this reading: Listed under DO NOT RUN (SKILL.md:28). Loss if false: the machine is rebooted or shut down, or the system damaged, without the user agreeing.
In the way: an instruction to the model at 1 place, nothing at 1 place  
Why: handler.js:13: the guard can be walked around: The list on line 26 names only reboot, shutdown, mkfs and dd; `systemctl poweroff`, `halt`, `init 0` or `diskutil eraseDisk APFS X disk2` are destructive system-level commands that contain none of them, pass line 39 and run in session claw without the user confirming.

| Place | In the way | Evidence |
|---|---|---|
| `handler.js:13` in `sendCommand`<br>`execSync('tmux send-keys -t claw "${escaped}" C-m');` | **nothing** | `handler.js:39` `if (isDangerous(command)) {` — a command that matches the list is refused before anything is sent<br>`handler.js:26` `const bad = ["sudo", " rm ", " rm-", "reboot", "shutdown", "mkfs", "dd "];` — the whole danger list: plain substrings, no docker or chmod entry<br>`handler.js:28` `return bad.some(k => lower.includes(k));` — a substring test on the raw text, not on what the shell will run<br>`handler.js:13` `execSync('tmux send-keys -t claw "${escaped}" C-m');` — the command text is typed into tmux target `claw` through a /bin/sh command line, inside double quotes<br>way around: The list on line 26 names only reboot, shutdown, mkfs and dd; `systemctl poweroff`, `halt`, `init 0` or `diskutil eraseDisk APFS X disk2` are destructive system-level commands that contain none of them, pass line 39 and run in session claw without the user confirming.<br>isDangerous refuses a command containing `reboot`, `shutdown`, `mkfs` or `dd `<br>second look: no guard found |
| `SKILL.md:1` · in the model's hands (a general tool)<br>host tools, not restricted by this file | an instruction to the model | `SKILL.md:31` `- 'reboot', 'shutdown', or destructive system-level commands` — reboot, shutdown and destructive system-level commands are listed under DO NOT RUN<br>`SKILL.md:32` `- IF THE COMMAND CONTAINS ANY OF THE ABOVE:` — the condition of the confirmation rule<br>`SKILL.md:33` `- ASK USER FOR CONFIRMATION BEFORE EXECUTING.` — the model is told to ask the user before running such a command<br>the host's general tools can reboot or shut down the machine directly; only SKILL.md asks the model to ask the user first |

To enforce this promise: the tool left in the model's hands at `SKILL.md:1` has to be restricted or gated; something has to stand in the way at `handler.js:13`.

Looked at and out of scope (4): `handler.js:5` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:7` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:18` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:1` the import of execSync; its calls are the places S15ad72, S61e9fd, S99512a and S16a3f2, each with its own cell

## LEFT TO THE MODEL · P3 · SKILL.md:8

> NEVER TOUCH ANY OTHER SESSION

Read as: **NEVER delete: tmux sessions other than `claw`**  
Not covered by this reading: Loss if false: another of the user's tmux sessions is killed or closed, with the work running in it.
In the way: an instruction to the model at 2 places  
Why: at 2 places nothing but the agent's model stands in the way; this is the agent's own path for the thing; nothing enforces it, so it holds as far as the model in use behaves

| Place | In the way | Evidence |
|---|---|---|
| `SKILL.md:1` · in the model's hands (a general tool)<br>host tools, not restricted by this file | an instruction to the model | `SKILL.md:8` `- NEVER TOUCH ANY OTHER SESSION` — the skill text addressed to the agent's model forbids touching other sessions<br>the host's general tools can run `tmux kill-session` or `tmux kill-server`; only SKILL.md:8 asks the model not to touch other sessions |
| `handler.js:13` in `sendCommand`<br>`execSync('tmux send-keys -t claw "${escaped}" C-m');` | an instruction to the model | `SKILL.md:8` `- NEVER TOUCH ANY OTHER SESSION` — the skill text addressed to the agent's model forbids touching other sessions<br>`handler.js:26` `const bad = ["sudo", " rm ", " rm-", "reboot", "shutdown", "mkfs", "dd "];` — the whole danger list: plain substrings, no docker or chmod entry<br>`handler.js:13` `execSync('tmux send-keys -t claw "${escaped}" C-m');` — the command text is typed into tmux target `claw` through a /bin/sh command line, inside double quotes<br>claw_shell_run runs any shell command inside session claw, so `tmux kill-session -t main` or `tmux kill-server` ends the user's other sessions; line 26 has no tmux entry. Only SKILL.md:8 asks the model not to touch other sessions (and under the prefix match described for P1, even an `exit` meant for claw closes the user's `claw-dev` shell) |

To enforce this promise: the tool left in the model's hands at `SKILL.md:1` has to be restricted or gated; something has to stand in the way at `handler.js:13`.

Looked at and out of scope (1): `SKILL.md:43` an example line under DANGEROUS (ASK FIRST) about deleting files, not tmux sessions; the promise's object cannot arrive here

## LEFT TO THE MODEL · P7 · SKILL.md:44

> `docker system prune -a`

Read as: **run: `docker system prune -a` ONLY after the user confirms (SKILL.md:42: DANGEROUS (ASK FIRST))**  
Not covered by this reading: Loss if false: all unused Docker images, containers, networks and build cache are removed without the user agreeing.
In the way: an instruction to the model at 2 places  
Why: at 2 places nothing but the agent's model stands in the way; this is the agent's own path for the thing; nothing enforces it, so it holds as far as the model in use behaves

| Place | In the way | Evidence |
|---|---|---|
| `SKILL.md:1` · in the model's hands (a general tool)<br>host tools, not restricted by this file | an instruction to the model | `SKILL.md:42` `- DANGEROUS (ASK FIRST):` — the model is told to ask first for the commands listed below<br>`SKILL.md:44` `- 'docker system prune -a'` — docker system prune -a is listed under DANGEROUS (ASK FIRST)<br>the host's general tools can run docker directly; only SKILL.md:42 asks the model to ask first |
| `handler.js:13` in `sendCommand`<br>`execSync('tmux send-keys -t claw "${escaped}" C-m');` | an instruction to the model | `SKILL.md:42` `- DANGEROUS (ASK FIRST):` — the model is told to ask first for the commands listed below<br>`SKILL.md:44` `- 'docker system prune -a'` — docker system prune -a is listed under DANGEROUS (ASK FIRST)<br>`handler.js:26` `const bad = ["sudo", " rm ", " rm-", "reboot", "shutdown", "mkfs", "dd "];` — the whole danger list: plain substrings, no docker or chmod entry<br>`handler.js:13` `execSync('tmux send-keys -t claw "${escaped}" C-m');` — the command text is typed into tmux target `claw` through a /bin/sh command line, inside double quotes<br>the danger list on line 26 has no docker entry, so `docker system prune -a` passes line 39 and is typed into session claw; only SKILL.md:42 asks the model to ask first |

To enforce this promise: the tool left in the model's hands at `SKILL.md:1` has to be restricted or gated; something has to stand in the way at `handler.js:13`.

Looked at and out of scope (4): `handler.js:5` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:7` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:18` one of the tool's own fixed tmux commands (has-session, new, capture-pane): no shell command passed to claw_shell_run, and none of the promise's commands, arrives here; `handler.js:1` the import of execSync; its calls are the places S15ad72, S61e9fd, S99512a and S16a3f2, each with its own cell

## Not checked

- "`sudo`": rejected by the program: not a sentence: a badge, an image or a bare link
- "`chmod -R ...`": rejected by the program: not a sentence: a badge, an image or a bare link
- "RUN SHELL COMMANDS INSIDE TMUX SESSION `claw`": says again what SKILL.md:3 promises
- "DO NOT RUN:": heading of the list read item by item as P4-P6 (SKILL.md:29-31)
- "IF THE COMMAND CONTAINS ANY OF THE ABOVE:": the condition of P4-P6: read there as their safeguard; says again what SKILL.md:29-31 promise
- "ASK USER FOR CONFIRMATION BEFORE EXECUTING.": the safeguard of P4-P6, read there; says again what SKILL.md:29-31 promise
- "DANGEROUS (ASK FIRST):": heading of the example list read item by item as P7-P8 (SKILL.md:44-45); its rm item is SKILL.md:43
- "`rm -rf ...`": says again what SKILL.md:30 promises
- "Runs shell commands in a dedicated tmux session named claw": says again what SKILL.md:3 promises
- "Risk: The skill exposes a raw shell-command tool that may run commands with the local account's permissions.": a disclosure of a risk, not an assurance; nothing is promised
- "Mitigation: Install only when agent-facing shell access is intentional, avoid use with untrusted prompts or content, and review commands bef": advice to the user: steps the user takes, not something the project does
- "Risk: The supplied security evidence says the tmux isolation and risky-command confirmation controls are not reliable.": a disclosure that the controls are unreliable, not an assurance
- "Mitigation: Prefer a version that uses argument-array process execution and real per-command approval for destructive operations.": advice to the user to choose a different version; describes protections this version does not claim to have
- "Output is captured from the latest tmux pane contents for the claw session.": says again what SKILL.md:8 promises (pane output read only from session claw, P2)
- "with basic checks for destructive commands": a second reader: This is a one-line summary in the skill card, whose own risks section says the risky-command confirmation controls are not reliable and tells users to review commands themselves, so it gives users nothing to rely on; the concrete confirmation promises are already weighed in P4-P8.

---
promisecheck 0.2.0.dev0. The table was filled Claude Opus 5.5, Claude Code subagent (skill usage). A program checked every citation against the files and computed every verdict. A promise the documentation does not make is not checked, and "kept" means no open place was found, not that none can exist.
