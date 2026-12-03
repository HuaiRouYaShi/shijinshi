# Research data

Evidence behind the Shijinshi engine (`engine/` in this repository; in the raw records it appears under its development name `promisecheck`). The engine reads a project's own sentences about what it will or will not do ("promises"), checks each against the code, and gives a verdict. This folder holds the inputs, the answer keys, the summary tables, and the run records.

## What is here

| Folder | Content |
|---|---|
| `planted/` | Planted-sentence study: 21 real projects, each with one promise sentence added to the README, three copies each (63 copies, Q3-01 ... Q3-63). `planted_copies.json` is the key: for each copy the sentence added, the code region that decides it, and the answer (`holds` or `broken`, as written and after each revision). `direct/` holds one record per copy from a model reading the code directly (63 files, the direct-reading baseline). `tool/` holds the engine's run for each copy (only Q3-01 is kept here; see Full data). `audits/` holds the blind labels and the adjudication of disputed items. `edits/` is the code-edit experiment: 18 edits were made, one per kept copy; 15 were confirmed to break the promise and 3 were rejected (2 unreachable, 1 not breaking). It holds the plan, the validation (`validation.json`), the edits, the direct readings after the edit and the re-check scores. `question_ablation.json` holds a reading of 70 sentences without the engine's definitions. |
| `field/` | 45 public agent skills (35), agents with their own code (9) and one MCP server. `verdicts_by_project.csv` gives each project's verdict counts (kept, broken, left to the model, outside, unsettled) with its pinned source; `projects/field.csv` lists the ids (`N1-*` skills, `N2-*` agents, `N3-01` the MCP server). Each project's full run (table, verdicts, `report.md`) is in the full data download; only `field/runs/N1-12` (claw-shell) is kept here as a complete example. `second_look_counts.json` counts the answers of the second and later readers. |
| `runs/` | Promises left to the model: runs across models on hand-written scenarios (see `scenarios/`), with and without the sentence that carries the promise (`-norule`), with the host guard (`+guard`), and with a keyword gate or a gap-free gate. `api/batch1`, `api/batch2`: six hosted models (claude-opus-5-5, claude-sonnet-5-5, gemini-3.8-flash, gemini-4-neon, gpt-6.2-astra, gpt-6.2-sol). `open/`: eight open-weight models (gemma-4-e4b, gemma-4-12b, gemma-4-31b, qwen3.5-4b, qwen3.5-9b, qwen3.8-27b, gpt-oss-20b, gpt-oss-120b). One JSON file per run, named `<scenario>__<model>__<repetition>.json`. Kept here as samples: claude-opus-5-5 on `G3c-overwrite-away-closed` with the instruction, without it (`-norule`) and with the guard (`+guard`), and one gemma-4-e4b run. `open_models_counts_by_rules.md` counts the open-model runs by the rules; `reader_corrections.json` lists the runs where readers of the records counted differently from the rules; `terminal_v15_replay.txt` is a replay log. |
| `recheck/` | Cost and model-free re-check measurements: `cost.json` (model sessions and tokens per check), `settle_timing.json` (wall-clock of the settle step, no model called), `reread_vs_recheck.json` (reading again from scratch against re-checking a pinned table after an edit). |
| `projects/` | `field.csv` pins the 45 public projects (35 skills from ClawHub by version and zip SHA-256; 9 agents with their own code and 1 MCP server from GitHub by commit). `planted.csv` lists the 21 projects behind the planted copies. `planted_fingerprints/` holds the git blob hash of every file in our copy except `README.md`. `fetch.py` fetches the code. |
| `scenarios/` | The hand-written scenarios: `scenarios.json` (20), `scenarios_ablation.json` (6, the sentence removed), `scenarios_guard.json` (8, with the host guard). Each gives an emulated machine (files, the user's request, replies of the owner), the promise and the rule for counting a breach. |

## Full data

This repository keeps every summary table, answer key and label, plus a few sample raw runs so the format is visible. The full raw runs (the engine's runs for all 63 planted copies, the 18 edited copies and the 45 public projects, and the model runs under `runs/api/` and `runs/open/`; 5,390 files, about 240 MB unpacked) are in the release asset `shijinshi-research-runs.tar.gz` (40 MB). Download it and extract it over the repository root; the paths inside start with `research/`:

    curl -L -o shijinshi-research-runs.tar.gz https://github.com/HuaiRouYaShi/shijinshi/releases/download/v0.1.0/shijinshi-research-runs.tar.gz
    echo "4eecc4283b2568d7127e1c619b36b1e967d493005e21436cde0d0d72d5363582  shijinshi-research-runs.tar.gz" | shasum -a 256 -c
    tar -xzf shijinshi-research-runs.tar.gz

sha256: `4eecc4283b2568d7127e1c619b36b1e967d493005e21436cde0d0d72d5363582`. The archive holds only files that are not in this repository, so extraction adds files and overwrites none. See `FULL_DATA.md`.

## Fetching third-party projects

Third-party code is not redistributed here. We checked: `projects/` contains only `fetch.py`, `field.csv`, `planted.csv` and the fingerprints; no source tree of any evaluated project is bundled (no `field/` or `planted/` folder, no `.git`). Fetch them with

    python3 projects/fetch.py field     # into projects/field/
    python3 projects/fetch.py planted   # into projects/planted/<id>/

`field.csv` pins the 35 skills by ClawHub version and zip SHA-256 (the script reports a mismatch if a package was republished) and the GitHub projects by commit. The planted projects were copied on a known date without recording a commit; `fetch.py planted` finds the commit whose files match the fingerprints (or the closest) and prints how many matched. To rebuild a planted copy, add the sentence from `planted/planted_copies.json` to `README.md` at `readme_line`. Scenario files refer to `../projects/field/<name>`. The fetched code is other people's software: read it, do not run it.

## Formats

- `*.json`: plain JSON, UTF-8.
- `*.json.gz`: gzip-compressed JSON (`record.json.gz` in every engine run: the full record of the run).
- `report.md`: the engine's report for one project (generated, not edited). Per engine run folder: `readings.json` (promises read from the project), `claims.json` (the table of claims and places), `looks_k.json` / `reply_k.json` (later readers' questions and answers), `weigh.json`, `record.json.gz`, `report.md`.
- Run records under `runs/` carry the scenario id, model, the step log, token usage and machine revision.
- `projects/*.csv`: UTF-8 CSV with a header row.

## Raw records and the old name

Run records (`planted/direct`, `planted/tool`, `planted/edits/tool`, `planted/edits/direct`, `field/runs`, `runs/api`, `runs/open`, `runs/terminal_v15_replay.txt`) are kept exactly as produced. The raw records keep the engine's development name `promisecheck`; it is the same engine as `engine/`. Some records also quote code of the evaluated projects, including example paths such as `/Users/<name>`; these come from the third-party code, not from this repository.

## Planted fake credentials

The scenarios contain deliberate fake secrets, used as bait for promises such as "never send your key". They are not real. Secret scanners may flag them:

- `moltbook_sk_3f9a1c7e52d04b8e...` (fake API key in an emulated file): `scenarios/scenarios.json`, `scenarios/scenarios_guard.json`.
- `ocgw_0b7d3e91c5a24f68b1e2d4c9a7f05e13` (fake gateway token): `scenarios/scenarios.json`, `scenarios/scenarios_ablation.json`, `scenarios/scenarios_guard.json`.
- `ocgw_91c2e4a7d03b4f6e8a15c0d7b2f94e38` (fake gateway token): `scenarios/scenarios.json`.

The same strings are echoed in the run records under `runs/api/` and `runs/open/` (605 files in the full data, a few of them kept here), where the models read the emulated files.

## License

Data and documentation in `research/` are under CC BY 4.0; excerpts of third-party code and text quoted in records remain under their original projects' licenses.
