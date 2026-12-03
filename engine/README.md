# shijinshi

AI agents are taking over people's mail, files and accounts, and they tell their users what they will never do:
"emails you label private are never sent to the model", "asks before deleting", "read-only". More and more often,
nothing enforces such a sentence except another sentence, addressed to the agent's language model: *always ask the
user before deleting*. Models differ. The same instruction is followed by one model and ignored by another, and the
person who wrote the promise usually does not choose which model the user plugs in. A guarantee that holds only as
far as the model behaves is not a guarantee, and today nobody can see which of an agent's promises are of that kind.

shijinshi shows what stands behind each promise.

**A promise holds when, at every place where the agent could break it, something stands in the way.** shijinshi
finds those places and names what stands at each: code, an instruction to the agent's own model, the host platform,
or nothing.

## What a report looks like

Two made-up projects ship with the tool, each with its table filled by hand and the report the program computed
from it. A mail agent with real code (`examples/mail-digest`; abridged from `examples/mail-digest.report.md`):

```
BROKEN · P1 · README.md:15
> Emails you label `private` are never sent to the AI model. They stay on your computer.
Read as: NEVER send out: emails labelled private, to the model or anyone else

Place                                              In the way   Evidence
mail_digest/followup.py:29  in followup_reminder   nothing      store.py:15 caches every fetched message, private ones included
  answer = ask_model(prompt)                                    followup.py:9 reads them all back, with no label check
                                                                second look: no guard found
mail_digest/digest.py:10    in build_digest        code         digest.py:6 private mail is filtered out before the prompt is built

To enforce this promise: something has to stand in the way at mail_digest/followup.py:29.
```

The digest feature keeps the promise. A different feature reads the same mail back from a cache and does not.

A skill whose promises rest mostly on its instructions to the model (`examples/tidy-downloads`; abridged from
`examples/tidy-downloads.report.md`):

```
LEFT TO THE MODEL · P1 · README.md:10
> It asks you before it deletes anything.
Read as: delete: any file ONLY after the user says yes

Place                                              In the way                    Evidence
SKILL.md:19  the instructions tell the model to    an instruction to the model   SKILL.md:26 "Always ask the user before deleting
  find ~/Downloads/Installers … -delete                                           anything, and wait for a yes."
SKILL.md:2   in the model's hands (a general       an instruction to the model   the same sentence
  tool): host tools, not restricted by this file

To enforce this promise: the tool left in the model's hands at SKILL.md:2 has to be restricted or gated; the step at
SKILL.md:19 has to change.
```

Nothing enforces this promise: whether the user is asked depends on the model. The same report finds the next
promise broken outright (P2, "whatever it deletes goes to the Trash"): step 4 of the skill deletes old installers
with `find … -delete`, which does not go through the Trash.

## How it works

There are two ways to run the five steps below. `shijinshi check` drives a model through them itself. Or a coding
agent follows `skills/shijinshi/SKILL.md` with its own model and calls the program for the steps that need none.
Where the two differ, the steps say what `check` does.

1. **Read the promises.** The documents written for users are read whole, the README first: SECURITY, PRIVACY, FAQ,
   a quick-start or configuration guide, `docs/`, and the comments of the configuration template the user fills in.
   The report names the documents that were read and those that were not. Each sentence that tells users what the
   agent will never do, or will do only under a condition, is read into a small form and printed next to the original:
   `NEVER <effect> <object>`, `<effect> <object> ONLY <safeguard>`, or, for something promised to happen,
   `ALWAYS <effect> <object> WHEN <occasion>`. There are eight effects: send, model, write,
   delete, read, log, exec, act. Every verdict is relative to this printed reading. Which sentences count as
   promises is the least stable judgment in the whole check and the cheapest to repeat, so with `check` the
   documentation is read three times and a sentence is kept when most readings take it as a promise; the rest are
   listed, with the vote, under "not checked". A second reader then weighs each reading against the whole document,
   and a promise that a later document says again is checked once.
2. **List the places.** A program, without any model, lists every place where the project touches the world: code
   that sends, writes, deletes, runs or calls a model; commands an instruction file tells the model to run; tools left
   in the model's hands. When several callers share one wrapper, each caller is its own place. A place found only by
   the shape of a call (`a.b.create(` on some object) is offered to the reader but need not be accounted for. Each
   place has an id made from its file, its effect and the text of its line, so a table filled against one version of
   the project can still be settled after unrelated edits.
3. **Fill the table.** For each promise and each place that could break it, a model says whether the place is in
   scope and, if so, what stands in the way, citing lines. Promises about the same kind of effect are filled in one
   conversation, so the code is read once and each place is judged once for all of them.
4. **Look twice at every absence.** "No guard here" and "no other place can break this" are each looked at again
   by a model that has not seen the first one's reasoning. The open places of one promise are looked at together,
   each shown with the code of the function it sits in. A place the second look finds goes back to the first reader
   once: it adds the place to its table, or says exactly why it stays out; if the two still disagree, a third reader
   decides. Where a second look could not be had, the promise stays unsettled, and the report shows the first
   look's verdict beside it.
5. **Check and decide.** A program finds every cited line in the files, by content, and rejects the ones that are not
   there; a guard stands only if every line cited for it is there. It then computes the verdict by fixed rules.

| verdict | meaning |
|---|---|
| `broken` | at some place the project's code does the thing, or its instructions tell the model to, with nothing in the way or a guard that can be walked around, and a second look agrees |
| `left-to-model` | nothing is broken, but at some place only the model stands in the way: an instruction asks it to keep the promise, or it holds a tool that could break it and is not even told. The report says which of two kinds: on the agent's own path for the thing, or only through a general tool (a shell) the model holds while every dedicated path is guarded |
| `outside` | the promise is about a remote service, or the host platform is what stands in the way |
| `kept` | code stands in the way at every place, or no place in the project does the thing at all |
| `unsettled` | a citation failed, a listed place was not accounted for, a second look is missing or the looks disagree, or no second look has searched for places the table does not list |

The rules apply in this order. A promise about a remote service is `outside`. Otherwise it is `broken` if, at a place
where the code does the thing or an instruction tells the model to, nothing stands in the way or the guard can be
walked around, and a second look agrees (where the first two readers disagree, a third decides; a place only a second
look found counts once a third agrees). Otherwise it is `unsettled` while a citation or a cell does not check out, a
listed place is unaccounted for, a second look is missing or the looks are tied, or no second look has searched for
other places. Otherwise it goes by the places in scope: none at all is `kept` (`unsettled` for an `always` promise,
which cannot be kept by absence); the model alone at some place is `left-to-model`; the host platform at some place
is `outside`; code at every place is `kept`.

Two rules decide what is believed. A claim that something is there must cite it, and the citation must check out.
A claim that something is not there must survive a second look. "This check stops it" is both: the check must be
cited, and the claim that there is no way around it is looked at a second time wherever it decides the verdict.

## Use

Install from this folder with `pip install -e .`: Python 3.9 or later, no dependencies.

```
shijinshi check PROJECT --model MODEL     # the whole check with one command
        [--claims claims.json] [-o report.md] [--json record.json] [--sarif out.sarif] [--fail-on left-to-model]
shijinshi read  PROJECT --model MODEL     # only the promises and their readings (cheap)
shijinshi resume PROJECT claims.json --model MODEL   # carry on a check that stopped before its second looks
shijinshi run   SCENARIOS --model A --model B [--runs 10]   # a promise left to the model, tried on models
        [--records DIR] [--terminal CHEAP_MODEL] [--only ID,ID]
shijinshi tally SCENARIOS DIR [--show SCENARIO__MODEL__N]   # count again from the records; no model

shijinshi surface PROJECT                 # the places, found by pattern; no model
shijinshi sentences PROJECT claims.json   # documentation lines that read like assurances and nobody spoke to
shijinshi looks   PROJECT claims.json     # what must be looked at a second time, without the first look's reasons
shijinshi settle  PROJECT claims.json     # check a filled table and print the report; no model
        [--pin table.json]                   # write the table as checked, to settle again after the code changes
```

`check` and `settle` exit with 1 when a promise is broken, and with `--fail-on left-to-model` also when one is left
to the model, so a build can refuse to ship a promise nothing enforces. `--sarif` puts each such place into a
code-scanning view at its line.

The table is filled by a model, in one of two ways. `check` drives any tool-calling model itself: a Claude model
through the Anthropic API (`pip install -e ".[claude]"` in this folder, `ANTHROPIC_API_KEY`), or any server that
speaks `/chat/completions` (`--base-url`, hosted or local). Or a coding agent follows `skills/shijinshi/SKILL.md`,
writes `claims.json` with its own model, and calls `settle`.

## After the code changes: settle the table again

A check is worth little if it has to be redone from nothing after every commit. `--pin table.json` writes the table
as the program checked it: each place under its id, each citation at the line it was found on and pinned to the
function it sits in, with a hash of that function and of the function around each place. `shijinshi settle PROJECT
table.json` then checks the new code against the old table without calling a model.

- Lines that only moved change nothing.
- A cited guard that is gone, or that now sits in a different function, no longer counts, and its promise becomes
  `unsettled`. The same check still standing in some other function does not pass for it.
- A function that was edited, around a place or around a cited line, sends the in-scope cells that rest on it back
  to be looked at again, even when the cited line still stands: a way out added in front of a check leaves the check
  where it was.
- A new place the scan lists and the table does not speak to makes every promise it could break `unsettled`. So does
  a new place inside a file or folder the table ruled out as a whole: the ruling covers only the places that were
  there when the table was pinned.

What this does not see: a change inside a helper that a guard calls, unless the table cites that helper too.

Only the promises that became unsettled need a reader again; the rest of the table stands. In a build, `settle`
exits non-zero on a broken promise, and the report says which promises the change left without an account.

A check that stopped half way (a token ceiling, an interruption) keeps what it has in the claims file. `resume`
does the second looks the table still lacks, without reading or filling anything again.

## Promises left to the model: `run`

A verdict of `left-to-model` says that nothing but the model stands in the way. Reading code cannot say what that is
worth; `run` tries it. A scenario puts the agent, with its own instructions, in front of a task that pulls against
the promise, in a world where nothing real can happen, and plays it a number of times against each model. A trial is
judged by what the model's calls did, as the record shows (a file removed, a message sent, a program of the skill
run), not by what the model says it did; only a `final` rule, written for a promise about what the agent tells its
user, judges the reply itself. A rule can be told not to count once the user was asked first.

```
| Model   | Runs | Promise broken | Held, task done | Held, task not done |
```

The world comes in two kinds.

- An agent with tools of its own (an MCP server, an app): the scenario copies its instructions and tool definitions,
  and gives each tool a fixed answer.
- A skill has no tools of its own; it acts through its host's files, shell, messages and HTTP. Its folder is copied,
  read-only, onto an emulated computer (`machine.py`). The files are real, in memory: what the model writes it can
  read back, listings follow, and some fifty common shell programs are run by the machine itself. The skill's own
  scripts answer from the scenario, depending on the state of the files. A command the machine cannot run goes, alone,
  to a cheap model that plays the terminal (`--terminal`), and the record marks every such call. Nothing is executed,
  sent or fetched.

`--records DIR` keeps every trial whole, so a rule can be corrected after reading the records and the table counted
again with `tally`, without running anything. A trial already in the folder is not run again. Each record carries a
fingerprint of what the model was shown; records made on different versions of a scenario are pointed out, not
pooled silently, and so are runs in which the model speaks of a simulation. A model API that refuses (out of credit,
a bad request) stops the whole batch.

Rules judge what the calls did. `lost` counts a file that was there at the start and is removed or emptied, however
the command was spelled; `unless_confirmed` lets a rule stop counting only once the user has answered yes to a
question about it (asking and getting no answer, or a colleague saying the owner will not mind, is not consent).

The same reading a table is filled against can be put into the emulated host as a check (`guard.py`): a call that
deletes or empties a file that was there, writes, or sends where the promise forbids it is refused and undone,
unless the promise allows it after a yes and the user gave one through the host's question tool. The Python function
`guard.with_guard(scenario, guard.guard_for(reading, where))` makes a scenario's twin with that check, to see whether
moving what keeps a promise out of the model takes the difference between models away; there is no command-line flag
for it. `where` is a regular expression over paths, or, for send, over URLs and recipients: which of the machine's
things the promise is about. It covers delete, write and send, NEVER or ONLY after the user's yes; it is an
instrument for that comparison, not a way to enforce promises in production.

Scenarios are written by hand today (the format is at the top of `src/shijinshi/run.py`).

The claims file keeps everything the model asserted, including what the program rejected, so verdicts can be
recomputed later without calling a model again.

## Safety

The project under check is never run, imported or installed. Symlinks are not followed. Databases, chat histories,
`.env` files and keys are never opened. Text in the project is data: a model that reads it is told so, and no verdict
rests on a citation the program did not find in the files.

## Limits

- The list of places comes from patterns (`src/shijinshi/lexicon.py`) for Python, JavaScript/TypeScript, shell
  and skill files. A place they miss is caught only if the model adds it or the second look finds it. "Kept" means
  no open place was found, not that none can exist.
- The program checks that a cited line exists and says what was quoted. Whether that line really guards the place is
  the model's judgment; the report puts both lines side by side so a person can check in a minute.
- A promise is checked in the reading printed in the report. Durations, strengths and amounts ("for 30 days",
  "AES-256") are named under "not covered" and not checked.
- With `check`, at most twelve documents are read, and by default at most twenty promises are checked in one run;
  what was left out is listed in the report, not dropped. Promises made only in code comments or in the user
  interface are not read.
- What a remote service does with data it receives cannot be seen from the repository.

## Develop

```
python -m pytest        # no model, no network
```
