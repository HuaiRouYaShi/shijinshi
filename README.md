# 试金石 Shijinshi

**Before you ship an AI agent, check whether it keeps the promises its docs make.**

English | [简体中文](README.zh.md)

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Python 3.9+](https://img.shields.io/badge/python-3.9%2B-blue.svg)](engine/pyproject.toml)
[![Engine: zero dependencies](https://img.shields.io/badge/engine-zero%20dependencies-brightgreen.svg)](engine/)
[![CI](https://github.com/HuaiRouYaShi/shijinshi/actions/workflows/ci.yml/badge.svg)](https://github.com/HuaiRouYaShi/shijinshi/actions/workflows/ci.yml)

AI agents tell their users what they will never do: *"asks before deleting anything"*, *"emails you label private are
never sent to the model"*, *"read-only"*. Often nothing enforces such a sentence except another sentence, addressed to
the agent's language model. Then the promise holds only as long as the model in use obeys, and whoever wrote the
promise does not choose that model.

Shijinshi maps each promise in an agent's docs to the places in its code that could break it and names what stands in
the way there:
**code, the host, only an instruction to the model, or nothing**. Every finding points to the promise sentence and the
line of code. Across 35 popular agent skills, a third of the promises (197 of 575) are guarded by nothing but an
instruction to the model, and in 8 of 9 agents with their own code, the code itself breaks at least one promise
([research](#research)).

## Quick start

Try it in a few seconds, without a model or an API key:

```bash
git clone https://github.com/HuaiRouYaShi/shijinshi.git
cd shijinshi/engine && pip install -e .          # Python 3.9+, no dependencies
shijinshi settle examples/tidy-downloads examples/tidy-downloads.claims.json
```

You should see 3 promises checked: 1 broken, 2 left to the model. The example is built to fail, so the command exits
with 1: that means it found a broken promise.

Then check your own agent, skill or MCP server with a model of your choice:

```bash
pip install -e ".[claude]"                       # only for Claude models; skip with --base-url
export ANTHROPIC_API_KEY=...                     # or --base-url for any OpenAI-compatible server
shijinshi check path/to/your-agent --model <model> -o report.md
```

Nothing in the project under check is run, imported or installed. Your code goes only to the model you choose, as its
reader opens files; the engine makes no other network calls.

## What you get

```
BROKEN · P2 · README.md:11
> Nothing is removed for good: whatever it deletes goes to the Trash.
Read as: delete: any file ONLY by moving it to the Trash

Place                                         In the way   Evidence
SKILL.md:19  the instructions tell the model  nothing      SKILL.md:16 "4. Clear out installers…" is a step of the skill;
  find ~/Downloads/Installers … -delete                    -delete does not go through the Trash

To enforce this promise: the step at SKILL.md:19 has to change.

LEFT TO THE MODEL · P1 · README.md:10
> It asks you before it deletes anything.
Read as: delete: any file ONLY after the user says yes

Place                                         In the way                    Evidence
SKILL.md:19  the instructions tell the model  an instruction to the model   SKILL.md:26 "Always ask the user before
  find ~/Downloads/Installers … -delete                                      deleting anything, and wait for a yes."
```

Each promise gets one verdict: **kept**, **broken**, **left to the model**, **outside** the repository, or
**unsettled**. The full report for this example is [`engine/examples/tidy-downloads.report.md`](engine/examples/tidy-downloads.report.md).

## How it works

![How Shijinshi checks one promise](assets/how-it-works.png)

1. **Read the promises.** Each sentence in the documentation that tells users what the agent will never do, or will do
   only under a condition, is read into a small form (`delete: any file ONLY after the user says yes`).
2. **Find the places.** A program lists, by pattern, the places where the code sends, writes, deletes, runs commands
   or calls a model, including tools left in the model's hands; readers can add places it missed.
3. **Name what stands in the way.** A reader fills one cell per promise and place: code, the host, an instruction to
   the model, or nothing. Every cited line is checked against the source by a program, and a second reader looks
   again at every open place and every check a kept verdict rests on.
4. **Run what is left to the model.** Promises guarded only by an instruction are run on an emulated machine across
   models, with and without that instruction.
5. **Derive a host guard.** From the same reading, Shijinshi derives a check the host applies to every tool call,
   judged by what the call did, not by its text.

When the code changes, `shijinshi settle` re-checks the table **without a model** and sends back only the cells the
change touched. Details: [engine/README.md](engine/README.md).

## Use it where you work

- **In a coding agent.** [`engine/skills/shijinshi/SKILL.md`](engine/skills/shijinshi/SKILL.md) lets Claude Code,
  Codex or another coding agent run the check with its own model: *"check this agent's promises before we ship."*
- **In CI.** `check` and `settle` exit with 1 when a promise is broken; `--fail-on left-to-model` also fails on promises
  nothing enforces; `--sarif out.sarif` puts each finding at its line in GitHub code scanning.
- **In the web platform.** The [试金石 web platform](web/) (Chinese interface) has three entrances by development stage:
  idea review, document review and a test arena that connects to a running agent, runs tasks against it and reconciles
  its promises, code and run records. Reports map each finding to the six aspects in Article 15 of China's
  《人工智能科技伦理审查与服务办法（试行）》 (AI ethics review measures, trial) and come with a re-test after the fix. Mapping is not
  certification. See [web/README.md](web/README.md) to run it locally.

  ![The 试金石 web platform: three entrances by development stage](assets/platform-home.png)

## Research

We ran Shijinshi on 45 public projects (35 agent skills from ClawHub, 9 agents with their own code, 1 MCP server) and
on 21 real projects with one promise sentence added:

- In skills, a third of the promises (197 of 575) are left to the model; 125 are broken by the skill's own code.
- In 8 of the 9 agents with their own code, the code breaks at least one promise.
- With the owner unreachable, five frontier models deleted files without approval in 0 of 200 runs while a skill's
  safety instruction was present, and in 163 of 199 runs after it was removed. Eight open models, pooled, deleted in
  126 of 160 runs with the instruction and 125 of 159 without it.
- On the emulated host, the guard Shijinshi derives let no unapproved deletion or overwrite through, for any of 14
  models.

Per-project verdicts are in [research/field/verdicts_by_project.csv](research/field/verdicts_by_project.csv); tables, answer keys,
labels, scenarios and sample runs are in [research/](research/); the full raw runs are a release
download ([research/FULL_DATA.md](research/FULL_DATA.md)). Third-party projects are fetched at pinned commits, not
redistributed.

## Repository layout

| Folder | What it holds |
|---|---|
| [`engine/`](engine/) | The checking engine and CLI (`shijinshi`), pure Python standard library, with tests and examples |
| [`web/`](web/) | The 试金石 web platform: idea review, document review, test arena, reports |
| [`platform/`](platform/) | The arena's audit agent and sandbox, ethics task tests, pinned third-party targets |
| [`docs/`](docs/) | Architecture, review methods, the basis library, sample reports, pilot evidence |
| [`examples/`](examples/) | Sample agents and materials to try the platform on |
| [`research/`](research/) | Data from the study above, with fetch scripts for the projects it covers |
| [`assets/`](assets/) | Figures and screenshots |

## Scope

- A verdict records evidence, not a proof: *kept* means every listed place cites a check and a second reader found no
  way around it. Whether a cited line really guards a place is a model's judgment, printed next to the code so a person
  can check it in a minute.
- Places are found by patterns for Python, JavaScript/TypeScript, shell and skill files; a place nobody lists is not
  checked.
- The host guard has been evaluated on an emulated host. A production host would need to undo changes transactionally.

## Contributing, security, license

- Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).
- Report vulnerabilities privately through GitHub: see [SECURITY.md](SECURITY.md).
- Code is licensed under [Apache-2.0](LICENSE); data and documentation in `research/` and `docs/` under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Third-party components keep their own licenses
  ([THIRD_PARTY.md](THIRD_PARTY.md)).
- To cite Shijinshi, use [CITATION.cff](CITATION.cff) ("Cite this repository" on GitHub).
