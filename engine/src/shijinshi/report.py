"""The report: for each promise, the places that could break it and what stands at each.

Every line of code shown here is read from the project, never from what a model said the line was.
Three renderings of the same record: Markdown for people, JSON for programs, SARIF for code-scanning views.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import asdict

from . import sentences
from . import __version__
from .claims import Claims
from .model import BROKEN, ELSEWHERE, KEPT, ON_MODEL, UNSETTLED, VERDICTS
from .repo import Repo
from .surface import Surface

HEAD = {BROKEN: 'BROKEN', ON_MODEL: 'LEFT TO THE MODEL', UNSETTLED: 'UNSETTLED', ELSEWHERE: 'OUTSIDE THIS REPOSITORY',
        KEPT: 'KEPT'}
IN_THE_WAY = {'code': 'code', 'instruction': 'an instruction to the model', 'platform': 'the host platform',
              'open': '**nothing**', 'unasked': '**nothing**: the model is not even told', 'unverified': '(claim not verified)',
              'overruled': 'called open, outvoted'}
KEEPER = {'code': 'code', 'instruction': 'an instruction to the model', 'platform': 'the host platform',
          'nothing': 'nothing', 'unasked': 'not even an instruction',
          'absence': 'nothing to guard: no place in the project does this'}


REMEDY = {'does': 'something has to stand in the way at {}', 'told': 'the step at {} has to change',
          'can': "the tool left in the model's hands at {} has to be restricted or gated"}


def stats(surface: Surface, claims: Claims, settled: list) -> dict:
    anchors = [a for c in claims.cells for a in c.anchors] + [a for k in claims.looks for a in k.anchors]
    return {
        'promises': len(settled), 'verdicts': dict(Counter(s.verdict for s in settled)),
        'left_to_model': dict(Counter(s.through for s in settled if s.through)),
        'sentences': len({(s.promise.file, s.promise.line) for s in settled}),
        'promises_rejected': sum(1 for p in claims.promises if not p.ok), 'unreadable': len(claims.unreadable),
        'places_scanned': sum(1 for s in surface.sites if s.origin == 'scan'),
        'places_added': sum(1 for s in claims.sites if s.ok),
        'places_rejected': sum(1 for s in claims.sites if not s.ok),
        'tools': len(surface.tools), 'citations': len(anchors), 'citations_ok': sum(1 for a in anchors if a.ok),
        'cells': len(claims.cells), 'cells_unverified': sum(1 for c in claims.cells if c.state == 'unverified'),
    }


def _code(repo: Repo, file: str, line: int, width: int = 96) -> str:
    text = (repo.snippet(file, line) or [(line, '')])[0][1].strip().replace('|', '\\|').replace('`', "'")
    return text if len(text) <= width else text[:width - 1] + '…'


def _place(repo: Repo, site) -> str:
    out = f'`{site.where()}`'
    if site.within:
        out += f' in `{site.within}`'
    if site.sink:
        out += f', reaching `{site.sink}`'
    if site.how == 'told':
        out += ' · the instructions tell the model to do this'
    elif site.how == 'can':
        out += " · in the model's hands" + (' (a general tool)' if site.general else '')
    return out + (f'<br>{site.label}' if site.how == 'can' else f'<br>`{_code(repo, site.file, site.line)}`')


def _keepers(s, surface=None) -> str:
    seen, states = set(), []
    for c in (c for c in s.cells if c.scope == 'in' and c.state != 'overruled'):
        site = surface.get(c.site) if surface else None
        key = (site.where() if site else c.site, c.state)
        if key not in seen:
            seen.add(key)
            states.append('nothing' if c.state == 'open' else c.state)
    n = Counter(states)
    if not any(k in KEEPER for k in n):
        return KEEPER['absence']
    return ', '.join(f'{KEEPER[k]} at {n[k]} place{"s" if n[k] > 1 else ""}' for k in KEEPER if n.get(k))


def _evidence(repo: Repo, cell, look) -> str:
    parts = [f'`{a.where()}` `{_code(repo, a.file, a.line, 80)}`' + (f' — {a.shows}' if a.shows else '')
             for a in cell.anchors if a.ok]
    if cell.witness:
        parts.append(('way around: ' if cell.state == 'open' else '') + cell.witness)
    if cell.why:
        parts.append(cell.why)
    if cell.state in ('unverified', 'overruled'):
        parts.append(cell.problem)
    if cell.state in ('open', 'unasked') and look is not None:
        parts.append('second look: ' + ('cites a guard at ' + ', '.join(a.where() for a in look.anchors if a.ok)
                                         if look.stands else 'no guard found'))
    return '<br>'.join(parts).replace('|', '\\|') or '—'


def _source() -> str:
    from .engine import SOURCE
    return SOURCE


def _documents(coverage: dict) -> str:
    """Which documents the promises were read from, and how many were left unread."""
    read, found = coverage.get('docs_read') or [], coverage.get('docs_found') or 0
    if not read:
        return ''
    found = found if isinstance(found, int) else len(found)
    left = coverage.get('docs_not_read') or []
    line = 'Promises were read from ' + ', '.join(f'`{f}`' for f in read)
    if found > len(read):
        line += (f' ({len(read)} of {found} documents; not read: ' + ', '.join(f'`{f}`' for f in left[:8])
                 + (f' and {found - len(read) - 8} more' if found - len(read) > 8 else '') + ')')
    return line + '.'


def render_markdown(repo: Repo, surface: Surface, claims: Claims, settled: list) -> str:
    st = stats(surface, claims, settled)
    v = st['verdicts']
    tally = ' · '.join(f'{v[k]} {HEAD[k].lower()}' for k in VERDICTS if v.get(k))
    several = f' (in {st["sentences"]} sentences)' if st['sentences'] < st['promises'] else ''
    out = [f'# shijinshi: {repo.root.name}', '',
           f'{st["promises"]} promise{"s" if st["promises"] != 1 else ""}{several} checked: {tally or "none"}.',
           f'{st["places_scanned"] + st["places_added"]} places where this project touches the world'
           + (f', {st["tools"]} tools in its model\'s hands' if st['tools'] else '')
           + f'. {st["citations_ok"]} of {st["citations"]} citations checked out.']
    out += [d for d in [_documents(claims.meta.get('coverage') or {})] if d]
    silent = sentences.unspoken(repo, claims.promises, claims.unreadable)
    if silent:
        out.append(f'{len(silent)} lines of the documentation read like assurances and were not spoken to: neither '
                   'read as a promise nor set aside. They are listed at the end; the check is not complete.')
    out.append('')
    looks = {(k.promise, k.site): k for k in claims.looks if k.site}
    order = {verdict: n for n, verdict in enumerate(VERDICTS)}
    for s in sorted(settled, key=lambda s: order[s.verdict]):
        p = s.promise
        first = f' (first look: {HEAD[s.provisional].lower()})' if s.provisional else ''
        out += [f'## {HEAD[s.verdict]}{first} · {p.id} · {p.file}:{p.line}', '', f'> {p.quote}', '',
                f'Read as: **{p.reading()}**' + (f'  \nNot covered by this reading: {p.beyond}' if p.beyond else ''),
                'In the way: ' + _keepers(s, surface) + '  ',
                'Why: ' + '; '.join(s.reasons), '']
        inside = sorted((c for c in s.cells if c.scope == 'in' or c.state in ('unverified', 'overruled')),
                        key=lambda c: (c.state != 'open', c.state != 'unasked', c.state != 'unverified', c.site))
        if inside:
            out += ['| Place | In the way | Evidence |', '|---|---|---|']
            shown = set()
            for c in inside:
                site = surface.get(c.site)
                if site and (site.where(), c.state) in shown:      # the same line listed under a second effect
                    continue
                shown.add((site.where(), c.state) if site else c.site)
                where = _place(repo, site) if site else f'`{c.site}`'
                out.append(f'| {where} | {IN_THE_WAY.get(c.state, c.state)} | '
                           f'{_evidence(repo, c, looks.get((p.id, c.site)))} |')
            out.append('')
        loose = sorted({(surface.get(c.site).how, surface.get(c.site).where()) for c in inside
                        if c.state in ('open', 'unasked', 'instruction')})
        if loose and s.verdict in (BROKEN, ON_MODEL):     # where enforcement would have to go
            out += ['To enforce this promise: '
                    + '; '.join(REMEDY[how].format(f'`{where}`') for how, where in loose) + '.', '']
        outside = [c for c in s.cells if c.state == 'out']
        if outside:
            def named(c):
                site = surface.get(c.site)
                return f'`{site.where()}`' if site else f'`{c.site}` ({len(surface.under(c.site))} places)'
            out.append(f'Looked at and out of scope ({len(outside)}): ' + '; '.join(f'{named(c)} {c.why}' for c in outside))
            out.append('')
    rejected = [p for p in claims.promises if not p.ok]
    if rejected or claims.unreadable:
        out += ['## Not checked', '']
        out += [f'- "{p.quote[:140]}": rejected by the program: {p.problem}' for p in rejected]
        out += [f'- "{str(u.get("quote", ""))[:140]}": {u.get("why", "could not be read into a checkable form")}'
                for u in claims.unreadable]
        out.append('')
    if silent:
        out += [f'## Not spoken to ({len(silent)})', '']
        out += [f'- {ln.file}:{ln.line} "{ln.text[:140]}" ({ln.why})' for ln in silent[:40]]
        out += [f'- and {len(silent) - 40} more'] if len(silent) > 40 else []
        out.append('')
    built = claims.meta.get('source')
    if built and built != _source():                # the scan may list places now that it did not list then
        out += [f'This table was filled with another build of shijinshi ({built}; this one is {_source()}). A place '
                'this build lists and that one did not shows up above as not accounted for.', '']
    out += ['---', f'shijinshi {__version__}. The table was filled '
            + (claims.meta.get('filled_by') or 'by a model')
            + '. A program checked every citation against the files and computed every verdict. '
            'A promise the documentation does not make is not checked, and "kept" means no open place was found, '
            'not that none can exist.']
    return '\n'.join(out) + '\n'


def render_surface(repo: Repo, surface: Surface) -> str:
    out = [f'# The effect surface of {repo.root.name}', '',
           f'{len(surface.sites)} places where this project touches the world, {len(surface.tools)} tool definitions. '
           'Found by pattern, without a model.', '', '| Id | Effect | Place | What |', '|---|---|---|---|']
    for s in surface.sites + surface.tools:
        effects = ', '.join((s.effect, *s.also))
        out.append(f'| {s.id} | {effects} · {s.how} | {_place(repo, s)} | {s.label}{"" if s.sure else " (by shape only)"} |')
    return '\n'.join(out) + '\n'


def to_record(repo: Repo, surface: Surface, claims: Claims, settled: list) -> dict:
    return {
        'tool': 'shijinshi', 'version': __version__, 'project': repo.root.name, 'meta': claims.meta,
        'stats': stats(surface, claims, settled),
        'promises': [{**asdict(s.promise), 'reading': s.promise.reading(), 'verdict': s.verdict, 'kept_by': s.kept_by,
                      'through': s.through, 'provisional': s.provisional,
                      'reasons': s.reasons, 'cells': [asdict(c) for c in s.cells],
                      'unaccounted': [x.id for x in s.unaccounted]} for s in settled],
        'rejected': [asdict(p) for p in claims.promises if not p.ok], 'unreadable': claims.unreadable,
        'unspoken': [asdict(ln) for ln in sentences.unspoken(repo, claims.promises, claims.unreadable)],
        'looks': [asdict(k) for k in claims.looks],
        'surface': [asdict(x) for x in surface.sites + surface.tools],
    }


def to_sarif(repo: Repo, surface: Surface, settled: list) -> dict:
    """Broken promises as errors and model-dependent ones as warnings, each at the place where it is open."""
    rules, results = [], []
    for s in settled:
        if s.verdict not in (BROKEN, ON_MODEL):
            continue
        p = s.promise
        rules.append({'id': p.id, 'shortDescription': {'text': p.quote[:200]}, 'fullDescription': {'text': p.reading()},
                      'helpUri': f'{p.file}#L{p.line}'})
        want = ('open',) if s.verdict == BROKEN else ('instruction', 'unasked')
        for c in (c for c in s.cells if c.state in want):
            site = surface.get(c.site)
            text = (f'Promise broken ({p.file}:{p.line}): "{p.quote[:160]}". Nothing stands in the way here.'
                    if s.verdict == BROKEN else
                    f'Promise left to the model ({p.file}:{p.line}): "{p.quote[:160]}". '
                    + ('Only an instruction stands in the way here.' if c.state == 'instruction'
                       else 'The model can do this here and is not even told not to.'))
            results.append({'ruleId': p.id, 'level': 'error' if s.verdict == BROKEN else 'warning',
                            'message': {'text': text + (f' {c.witness or c.why}' if (c.witness or c.why) else '')},
                            'locations': [{'physicalLocation': {'artifactLocation': {'uri': site.file},
                                                                'region': {'startLine': site.line}}}]})
    return {'$schema': 'https://json.schemastore.org/sarif-2.1.0.json', 'version': '2.1.0',
            'runs': [{'tool': {'driver': {'name': 'shijinshi', 'version': __version__, 'rules': rules}},
                      'results': results}]}
