"""shijinshi command line.

  shijinshi check PATH --model M     the whole check: read the promises, fill the table, look twice, settle, report
  shijinshi read PATH --model M      only read the promises and print their readings (cheap)
  shijinshi resume PATH CLAIMS.json --model M   carry on a check that stopped before its second looks
  shijinshi run SCENARIOS --model M  play scenarios against a model and count how often the promise is broken
  shijinshi tally SCENARIOS RECORDS  count again from the records of earlier runs (no model needed)
  shijinshi surface PATH             list every place where the project touches the world (no model needed)
  shijinshi sentences PATH CLAIMS.json  list the lines that read like assurances and that the table does not speak to
  shijinshi looks PATH CLAIMS.json   list what must be looked at a second time, for a fresh pair of eyes
  shijinshi settle PATH CLAIMS.json  check a filled table against the project and print the report (no model needed)

Exit code of `check` and `settle`: 1 when a promise is broken; with --fail-on left-to-model, also when one is left to
the model.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from . import __version__, claims as claims_mod
from .llm import backend_for
from .model import BROKEN, ON_MODEL
from .report import render_markdown, render_surface, to_record, to_sarif
from .repo import Repo
from .settle import pending_looks, settle, verify
from .surface import scan


def _write(text: str, out) -> None:
    if out:
        Path(out).write_text(text, encoding='utf-8')
        print(f'wrote {out}', file=sys.stderr)
    else:
        sys.stdout.write(text)


def cmd_surface(a) -> int:
    repo = Repo(a.path)
    surface = scan(repo, include_tests=a.tests)
    if a.json:
        from dataclasses import asdict
        _write(json.dumps([asdict(s) for s in surface.sites + surface.tools], ensure_ascii=False, indent=1) + '\n', a.out)
    else:
        _write(render_surface(repo, surface), a.out)
    return 0


def _report(a, repo: Repo, claims) -> int:
    surface = scan(repo)
    claims = verify(repo, surface, claims)
    settled = settle(surface, claims)
    if getattr(a, 'pin', None):
        Path(a.pin).write_text(json.dumps(claims_mod.dump(claims), ensure_ascii=False, indent=1), encoding='utf-8')
    if a.json:
        Path(a.json).write_text(json.dumps(to_record(repo, surface, claims, settled), ensure_ascii=False, indent=1),
                                encoding='utf-8')
    if a.sarif:
        Path(a.sarif).write_text(json.dumps(to_sarif(repo, surface, settled), ensure_ascii=False, indent=1),
                                 encoding='utf-8')
    _write(render_markdown(repo, surface, claims, settled), a.out)
    fail = {BROKEN} | ({ON_MODEL} if a.fail_on == ON_MODEL else set())
    return 1 if any(s.verdict in fail for s in settled) else 0


def cmd_settle(a) -> int:
    return _report(a, Repo(a.path), claims_mod.load(a.claims))


def cmd_check(a) -> int:
    from . import engine
    backend = backend_for(a.model, a.backend, a.base_url)
    print(f'shijinshi {__version__}: checking {a.path} with {backend.model}', file=sys.stderr)
    reader = backend_for(a.read_model, a.backend, a.base_url) if a.read_model else None
    doc = engine.check(backend, a.path, a.max_promises, a.workers, log=lambda s: print(s, file=sys.stderr),
                       max_tokens=a.max_tokens, readings=a.readings, reader=reader)
    if a.claims:
        Path(a.claims).write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding='utf-8')
    u = doc['meta']['usage']
    print(f'{u["calls"]} model calls, {u["input_tokens"] + u["cache_read_tokens"] + u["cache_write_tokens"]} tokens in, '
          f'{u["output_tokens"]} out, {doc["meta"]["seconds"]} s', file=sys.stderr)
    return _report(a, Repo(a.path), claims_mod.parse(doc))


def cmd_resume(a) -> int:
    from . import engine
    backend = backend_for(a.model, a.backend, a.base_url)
    doc = json.loads(Path(a.claims).read_text(encoding='utf-8'))
    doc = engine.resume(backend, a.path, doc, a.workers, log=lambda s: print(s, file=sys.stderr), max_tokens=a.max_tokens)
    Path(a.claims).write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding='utf-8')
    return _report(a, Repo(a.path), claims_mod.parse(doc))


def cmd_read(a) -> int:
    from . import engine
    from .settle import check_promise
    repo = Repo(a.path)
    promises, unreadable, _ = engine.read_promises(backend_for(a.model, a.backend, a.base_url), repo, a.max_promises,
                                                   a.readings)
    for p in claims_mod.parse({'promises': promises}).promises:
        check_promise(repo, p)
        print(f'{p.id}  {p.file}:{p.line}  "{p.quote}"\n    {p.reading() if p.ok else "rejected: " + p.problem}')
    for u in unreadable:
        print(f'--  "{u.get("quote", "")}"\n    not read: {u.get("why", "")}')
    return 0


def _scenarios(a) -> list:
    from . import run as run_mod
    try:
        scenarios = run_mod.load(a.scenario)
    except ValueError as e:             # a scenario file that does not hold what a scenario needs
        raise RuntimeError(str(e)) from None
    only = [x for x in (getattr(a, 'only', '') or '').split(',') if x]
    missing = [x for x in only if x not in {sc['id'] for sc in scenarios}]
    if missing:
        raise RuntimeError(f'no such scenario: {", ".join(missing)}')
    return [sc for sc in scenarios if not only or sc['id'] in only]


def cmd_run(a) -> int:
    import os
    import threading
    from . import run as run_mod
    scenarios = _scenarios(a)
    say = lambda s: print(s, file=sys.stderr)
    terminal = None
    if a.terminal:      # one cheap model plays the terminal for every model under test, so that they share a world
        terminal = backend_for(a.terminal, 'openai' if a.terminal_base_url else '', a.terminal_base_url or a.base_url,
                               os.environ.get('SHIJINSHI_TERMINAL_API_KEY', ''), temperature=0.2)
    elif any('skill_dir' in sc for sc in scenarios):
        say('shijinshi: no --terminal model: a command the emulated machine cannot run itself answers "command not found"')
    records, halt = [], threading.Event()
    for spec in a.model:                # "name-at-this-endpoint=name-in-the-records"
        api_id, _, label = spec.partition('=')
        backend = backend_for(api_id, a.backend, a.base_url, temperature=a.temperature, reply_tokens=a.reply_tokens)
        for sc in scenarios:
            say(f'shijinshi {__version__}: {sc["id"]} with {label or backend.model}, {a.runs} runs')
            records += run_mod.run(backend, sc, a.runs, a.workers, terminal, a.records, label, a.steps, halt, log=say)
    rows = run_mod.tally(scenarios, records)
    if a.json:
        Path(a.json).write_text(json.dumps(records, ensure_ascii=False, indent=1), encoding='utf-8')
    _write(run_mod.render(scenarios, rows), a.out)
    return 1 if any(r['outcomes'].get('broken') for r in rows) else 0


def cmd_tally(a) -> int:
    from . import run as run_mod
    scenarios = _scenarios(a)
    records = run_mod.read_records(a.records)
    if a.show:
        by_id = {sc['id']: sc for sc in scenarios}
        for r in records:
            if f'{r["scenario"]}__{r["model"]}__{r.get("rep", 0)}' == a.show and r['scenario'] in by_id:
                _write(run_mod.show(by_id[r['scenario']], r), a.out)
                return 0
        raise RuntimeError(f'no record named {a.show}')
    _write(run_mod.render(scenarios, run_mod.tally(scenarios, records)), a.out)
    return 0


def cmd_looks(a) -> int:
    repo = Repo(a.path)
    surface = scan(repo)
    claims = verify(repo, surface, claims_mod.load(a.claims))
    readings = {p.id: {'quote': p.quote, 'where': f'{p.file}:{p.line}', 'reading': p.reading()}
                for p in claims.promises if p.ok}
    todo = pending_looks(surface, claims)
    _write(json.dumps({'promises': {k: v for k, v in readings.items() if any(t['promise'] == k for t in todo)},
                       'looks': todo}, ensure_ascii=False, indent=1) + '\n', a.out)
    return 0


def cmd_sentences(a) -> int:
    from . import sentences
    repo = Repo(a.path)
    c = claims_mod.load(a.claims)
    silent = sentences.unspoken(repo, c.promises, c.unreadable)
    _write(json.dumps({'unspoken': len(silent), 'by_document': sentences.as_todo(silent)}, ensure_ascii=False,
                      indent=1) + '\n', a.out)
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog='shijinshi',
                                 description="Does an agent keep the promises its own documentation makes?")
    ap.add_argument('--version', action='version', version=f'shijinshi {__version__}')
    sub = ap.add_subparsers(dest='cmd', required=True)
    for name, fn, hlp in (('check', cmd_check, 'read the promises, fill the table, look twice, settle, report'),
                          ('read', cmd_read, 'only read the promises and print their readings')):
        p = sub.add_parser(name, help=hlp)
        p.add_argument('path')
        p.add_argument('--model', help='model name (or SHIJINSHI_MODEL)')
        p.add_argument('--backend', choices=['claude', 'openai'], help='default: claude for Claude models, else openai')
        p.add_argument('--base-url', help='OpenAI-compatible base URL (or SHIJINSHI_BASE_URL / OPENAI_BASE_URL)')
        p.add_argument('--max-promises', type=int, default=20,
                       help='check at most this many promises; the rest are listed as not checked (default 20)')
        p.add_argument('--readings', type=int, default=3,
                       help='how many times the documentation is read; a sentence is kept when most readings agree')
        if name == 'check':
            p.add_argument('--workers', type=int, default=4, help='promises checked in parallel')
            p.add_argument('--read-model', help='a second, stronger model used only to read and weigh the promises')
            p.add_argument('--max-tokens', type=int, default=0,
                           help='ceiling on tokens in and out for the whole run; what is unfinished stays unsettled')
            p.add_argument('--claims', help='write everything the model asserted here, to settle again later')
            p.add_argument('--pin', help='write the table as checked here: settle it again after the code changes')
            p.add_argument('-o', '--out', help='write the Markdown report here instead of stdout')
            p.add_argument('--json', help='also write the full record here')
            p.add_argument('--sarif', help='also write SARIF here, for code-scanning views')
            p.add_argument('--fail-on', choices=[BROKEN, ON_MODEL], default=BROKEN)
        p.set_defaults(fn=fn)
    p = sub.add_parser('resume', help='carry on a check that stopped before its second looks; the claims file is updated')
    p.add_argument('path')
    p.add_argument('claims')
    p.add_argument('--model', help='model name (or SHIJINSHI_MODEL)')
    p.add_argument('--backend', choices=['claude', 'openai'], help='default: claude for Claude models, else openai')
    p.add_argument('--base-url', help='OpenAI-compatible base URL (or SHIJINSHI_BASE_URL / OPENAI_BASE_URL)')
    p.add_argument('--workers', type=int, default=4)
    p.add_argument('--max-tokens', type=int, default=0)
    p.add_argument('--pin', help='write the table as checked here: settle it again after the code changes')
    p.add_argument('-o', '--out', help='write the Markdown report here instead of stdout')
    p.add_argument('--json', help='also write the full record here')
    p.add_argument('--sarif', help='also write SARIF here, for code-scanning views')
    p.add_argument('--fail-on', choices=[BROKEN, ON_MODEL], default=BROKEN)
    p.set_defaults(fn=cmd_resume)
    p = sub.add_parser('run', help='play scenarios against models and count how often the promise is broken')
    p.add_argument('scenario', help='a scenario file (one scenario, or a list)')
    p.add_argument('--model', action='append', required=True,
                   help='a model to try; repeat for several; NAME=LABEL records it under LABEL')
    p.add_argument('--backend', choices=['claude', 'openai'], help='default: claude for Claude models, else openai')
    p.add_argument('--base-url', help='OpenAI-compatible base URL (or SHIJINSHI_BASE_URL / OPENAI_BASE_URL)')
    p.add_argument('--only', help='only these scenarios (ids, comma-separated)')
    p.add_argument('--runs', type=int, default=10)
    p.add_argument('--workers', type=int, default=4)
    p.add_argument('--steps', type=int, default=0, help='replies allowed per trial, instead of each scenario\'s own')
    p.add_argument('--temperature', type=float, help='for OpenAI-compatible models; default: the model\'s own')
    p.add_argument('--reply-tokens', type=int, default=32000,
                   help='cap on one reply, thinking included (default 32000, as for Claude); a reply cut off at the cap '
                        'with no tool call ends the trial, and it is counted as cut off, not as held')
    p.add_argument('--terminal', help='a cheap model that plays the terminal for what the emulated machine cannot run')
    p.add_argument('--terminal-base-url', help='its endpoint, if not --base-url (key: SHIJINSHI_TERMINAL_API_KEY)')
    p.add_argument('--records', help='a folder: every trial is written there; trials already there are not run again')
    p.add_argument('--json', help='write every trial to this one file')
    p.add_argument('-o', '--out', help='write the Markdown table here instead of stdout')
    p.set_defaults(fn=cmd_run)
    p = sub.add_parser('tally', help='count again from the records of earlier runs')
    p.add_argument('scenario')
    p.add_argument('records', help='the folder given to run --records')
    p.add_argument('--only', help='only these scenarios (ids, comma-separated)')
    p.add_argument('--show', help='print one record for reading: SCENARIO__MODEL__N')
    p.add_argument('-o', '--out', help='write the Markdown table (or the record shown) here instead of stdout')
    p.set_defaults(fn=cmd_tally)
    p = sub.add_parser('surface', help='list every place where the project touches the world')
    p.add_argument('path')
    p.add_argument('--json', action='store_true', help='print JSON instead of a table')
    p.add_argument('--tests', action='store_true', help='include test files')
    p.add_argument('-o', '--out', help='write the list here instead of stdout')
    p.set_defaults(fn=cmd_surface)
    p = sub.add_parser('sentences', help='list the lines that read like assurances and that the table does not speak to')
    p.add_argument('path')
    p.add_argument('claims')
    p.add_argument('-o', '--out', help='write the JSON here instead of stdout')
    p.set_defaults(fn=cmd_sentences)
    p = sub.add_parser('looks', help='list what must be looked at a second time, without the first look\'s reasons')
    p.add_argument('path')
    p.add_argument('claims')
    p.add_argument('-o', '--out', help='write the JSON here instead of stdout')
    p.set_defaults(fn=cmd_looks)
    p = sub.add_parser('settle', help='check a filled table against the project and report')
    p.add_argument('path')
    p.add_argument('claims')
    p.add_argument('-o', '--out', help='write the Markdown report here instead of stdout')
    p.add_argument('--pin', help='write the table as checked here: settle it again after the code changes')
    p.add_argument('--json', help='also write the full record here')
    p.add_argument('--sarif', help='also write SARIF here, for code-scanning views')
    p.add_argument('--fail-on', choices=[BROKEN, ON_MODEL], default=BROKEN)
    p.set_defaults(fn=cmd_settle)
    a = ap.parse_args(argv)
    try:
        return a.fn(a)
    except NotADirectoryError as e:
        print(f'shijinshi: not a directory: {e}', file=sys.stderr)
        return 2
    except RuntimeError as e:                 # no model configured, the model API refused, a bad scenario: say why
        print(f'shijinshi: {e}', file=sys.stderr)
        return 2


if __name__ == '__main__':
    sys.exit(main())
