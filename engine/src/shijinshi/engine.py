"""The built-in engine: it drives a model through three jobs and hands what the model said to the program.

    read   the documentation read three times (by default) and a vote on which sentences are promises, then each
           reading weighed by a second reader, and a promise said again checked once: the promises and their readings
    fill   one conversation per group of promises about the same kind of effect, with read-only tools: the table
    look   fresh conversations that have not seen the first one's reasons, for every absence the verdict rests on:
           the second look

The engine never interprets an answer. It moves answers into a claims file; settle.py checks them and decides. The one
thing it does with the program's findings is hand them back once, so the model can correct a citation it got wrong.
"""
from __future__ import annotations

import concurrent.futures as cf
import hashlib
import re
import time
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

from . import __version__, claims as claims_mod, prompts, sentences
from .llm import Backend, OutOfBudget, parse_json  # noqa: F401  (parse_json is also read from here)
from .model import COVERS, OUTSIDE, Promise
from .repo import Repo, plain
from .settle import check_promise, pending_looks, verify
from .surface import Surface, body_at, scan

LIST_ALL = 60           # above this many places, the model gets them by file and asks for the ones it wants
DOC_FILES, DOC_CHARS, CHUNK = 12, 200_000, 60_000   # a document is read whole unless it is very long


def _source() -> str:
    """One hash over the tool's own code and prompts as loaded, so every record says what produced it."""
    h = hashlib.sha1()
    for f in sorted(Path(__file__).parent.glob('*.py')):
        h.update(f.name.encode() + b'\0' + f.read_bytes())
    return h.hexdigest()[:10]


SOURCE = _source()


def describe(s) -> str:
    extra = ''.join([f' in {s.within}' if s.within else '', f' -> really happens at {s.sink}' if s.sink else '',
                     ' [general tool]' if s.general else '', '' if s.sure else ' [by shape only]',
                     ' [a pointer, never in scope itself]' if s.pointer else '',
                     f' ({s.label})' if s.label else ''])
    effects = '/'.join((s.effect, *s.also))
    return f'{s.id}  {effects}  {s.how}  {s.where()}{extra} | {s.text[:120]}'


def places_text(sites: list) -> str:
    if len(sites) <= LIST_ALL:
        return '\n'.join(describe(s) for s in sites) or '(none: the program found no place of this kind)'
    by_file: dict = {}
    for s in sites:
        by_file.setdefault(s.file, Counter())[re.sub(r' through .*', '', s.label)] += 1
    general = [s for s in sites if s.general]
    return (f'There are {len(sites)}, too many to list. By file, with what kind of place and how many:\n'
            + '\n'.join(f'{f}  ({sum(kinds.values())}: ' + ', '.join(f'{n} {k}' for k, n in kinds.most_common()) + ')'
                        for f, kinds in sorted(by_file.items()))
            + '\nUse the `places` tool to see those in a file or folder, and rule whole files or folders out of scope '
              'by path where the object cannot arrive.'
            + ('\nGeneral tools, each of which needs a cell:\n' + '\n'.join(describe(s) for s in general) if general else ''))


def around(repo: Repo, sites: list, margin: int = 3, cap: int = 14_000) -> str:
    """The code around a short list of places, file by file with line numbers, so the first look at each place does
    not cost a round trip. Neighbouring windows are merged; nothing is shown past the cap."""
    windows: dict = {}
    for s in sites:
        for where in {s.where(), s.sink} - {''}:
            f, line = where.rsplit(':', 1)
            windows.setdefault(f, []).append((max(1, int(line) - margin), int(line) + margin))
    out, used = [], 0
    for f in sorted(windows):
        lines = repo.lines(f) or []
        merged = []
        for lo, hi in sorted(windows[f]):
            if merged and lo <= merged[-1][1] + 1:
                merged[-1][1] = max(merged[-1][1], hi)
            else:
                merged.append([lo, hi])
        block = f'--- {f}\n' + '\n  ...\n'.join(
            '\n'.join(f'{i}: {lines[i - 1][:200]}' for i in range(lo, min(hi, len(lines)) + 1)) for lo, hi in merged)
        if used + len(block) > cap:
            out.append(f'(code around the places in {len(windows) - len(out)} more files is not shown; read it with the tools)')
            break
        out.append(block)
        used += len(block)
    return '\n'.join(out)


def run_tool(repo: Repo, sites: list, name: str, args: dict) -> str:
    try:
        if name == 'ls':
            return repo.ls(args.get('path', '.'))
        if name == 'grep':
            return repo.grep(args.get('pattern', ''), args.get('path', ''))
        if name == 'read':
            return repo.read(args.get('path', ''), args.get('start', 1), args.get('end'))
        if name == 'places':
            path = str(args.get('path', '')).strip('/') + ('/' if str(args.get('path', '')).endswith('/') else '')
            here = [s for s in sites if s.file == path or (path.endswith('/') and s.file.startswith(path))]
            return '\n'.join(describe(s) for s in here[:200]) or f'(no listed place under {path})'
    except (TypeError, ValueError) as e:
        return f'(bad arguments: {e})'
    return f'(unknown tool {name})'


def converse(backend: Backend, system: str, user: str, repo: Repo, sites: list, steps: int, need: tuple = ()):
    """One conversation with the read-only tools, until the model answers with JSON that has the keys in `need`.
    Returns (session, answer); the answer is None when the model never gave one."""
    backend.usage.check()
    session = backend.open(system, prompts.TOOLS)
    reply = session.send(user)
    for _ in range(steps):
        if not reply.calls:
            break
        backend.usage.check()
        reply = session.send(results=[(c.id, run_tool(repo, sites, c.name, c.args)[:9000]) for c in reply.calls])
    else:
        if reply.calls:      # out of steps mid-search: answer the pending calls, then ask for the answer
            reply = session.send(prompts.OUT_OF_STEPS, [(c.id, '(no more tool calls)') for c in reply.calls])
    answer = parse_json(reply.text, need)
    if answer is None and not reply.calls:          # cut off, or prose: ask once more, compactly
        backend.usage.check()
        reply = session.send(prompts.ONLY_JSON)
        answer = parse_json(reply.text, need)
    session.last = ('[cut off] ' if reply.cut_off else '') + (reply.text or '(no text)')[-400:]
    return session, answer


# --- read ---

def doc_chunks(repo: Repo):
    """The documentation, numbered, in chunks a model can read in one go; and what was left out."""
    docs = repo.docs()
    chunks, used, read = [], 0, []
    for f in docs[:DOC_FILES]:
        lines = repo.lines(f) or []
        text, start = '', 1
        for i, line in enumerate(lines, 1):
            row = f'{i}: {line}\n'
            if len(text) + len(row) > CHUNK and text:
                chunks.append((f, start, text))
                text, start = '', i
            text += row
        if text.strip():
            chunks.append((f, start, text))
        used += sum(len(l) for l in lines)
        read.append(f)
        if used >= DOC_CHARS:
            break
    unread = [f for f in docs if f not in read]
    return chunks, {'docs_found': len(docs), 'docs_read': read, 'docs_not_read': unread[:40]}


_WORD = re.compile(r'[a-z0-9]+|[\u4e00-\u9fff]')
_FAMILY = {'send': 'out', 'model': 'out', 'act': 'out'}       # readings that differ only within a family are one promise


def _same_text(a, b) -> bool:
    """Two quotes of the same sentence: the same file, lines close by, words that overlap."""
    try:
        if a.file != b.file or abs(int(a.line or 0) - int(b.line or 0)) > 3:
            return False
    except (TypeError, ValueError):
        return False
    qa, qb = plain(str(a.quote or '')), plain(str(b.quote or ''))
    wa, wb = set(_WORD.findall(qa)), set(_WORD.findall(qb))      # words, or single characters where there are no spaces
    return bool(wa and wb) and (qa in qb or qb in qa or len(wa & wb) >= 0.6 * min(len(wa), len(wb)))


def _same_sentence(a: Promise, b: Promise, split: tuple = ()) -> bool:
    """Two readings of the same sentence as the same promise. When every reading gives the sentence one entry, the
    entries are one promise however they name its effect, and the vote settles the form. Only a sentence that some
    single reading split in two ("never sends or deletes") is kept apart by effect; "outside" goes with any of them."""
    if not _same_text(a, b):
        return False
    kin = OUTSIDE in (a.effect, b.effect) or _FAMILY.get(a.effect, a.effect) == _FAMILY.get(b.effect, b.effect)
    return kin or not any(_same_text(a, s) for s in split)


def _read_once(backend: Backend, chunks: list):
    promises, unreadable = [], []
    for f, start, text in chunks:
        session = backend.open(prompts.READ, [])
        answer = parse_json(session.send(shared=f'=== {f} (from line {start}) ===\n{text}').text, ('promises',)) or {}
        promises += [{**p, 'file': p.get('file') or f} for p in answer.get('promises') or [] if isinstance(p, dict)]
        unreadable += [u for u in answer.get('unreadable') or [] if isinstance(u, dict)]
    return promises, unreadable


def _read_listed(backend: Backend, repo: Repo, readings: list) -> tuple:
    """The lines that read like assurances and that no reading took up or set aside, read once more on their own:
    a reader skims a list of protections, so the program puts each line in front of it. What this pass reads
    counts as one reading, so the second reader weighs it like any sentence only some readings took."""
    said = [p for r in readings for p in r[0]] + [u for r in readings for u in r[1]]
    missed = sentences.unspoken(repo, said, [])
    promises, unreadable = [], []
    asks = []                                       # (file, text), each no longer than a chunk
    for f in dict.fromkeys(ln.file for ln in missed):
        text = ''
        for g in sentences.as_todo([ln for ln in missed if ln.file == f]):
            block = ('(under the heading: ' + g['under'] + ')\n' if g['under'] else '') + '\n'.join(g['lines']) + '\n'
            if text and len(text) + len(block) > CHUNK:
                asks.append((f, text))
                text = ''
            text += block[:CHUNK]
        if text:
            asks.append((f, text))
    for f, text in asks:
        session = backend.open(prompts.READ, [])
        answer = parse_json(session.send(f'These lines of {f} read like assurances, and a first reading of the document '
                                         'took none of them up. For each line, give a reading as a promise, or put it '
                                         f'under unreadable with the reason.\n=== {f} ===\n{text}').text,
                            ('promises',)) or {}
        promises += [{**p, 'file': p.get('file') or f} for p in answer.get('promises') or [] if isinstance(p, dict)]
        unreadable += [{**u, 'file': u.get('file') or f} for u in answer.get('unreadable') or [] if isinstance(u, dict)]
    return promises, unreadable, len(missed)


def weigh(backend: Backend, repo: Repo, raw: dict) -> dict:
    """A second reader's view of one reading, with the whole document in front of it: keep, outside, or drop."""
    p = _as_promise(raw)
    lines = repo.lines(p.file) or []
    document = '\n'.join(f'{i}: {line}' for i, line in enumerate(lines, 1))[:CHUNK * 2]
    top = next(iter(repo.docs()), p.file)           # what the project says it is, when the sentence is from elsewhere
    if top != p.file:
        document = (f'(the project describes itself, at the top of {top}, like this)\n'
                    + '\n'.join((repo.lines(top) or [])[:40])[:4000] + f'\n\n=== {p.file} ===\n' + document)
    else:
        document = f'=== {p.file} ===\n' + document
    session = backend.open(prompts.WEIGH, [])
    answer = parse_json(session.send(f'The sentence ({p.file}:{p.line}):\n"{p.quote}"\nThe reading: {p.reading()}'
                                     + (f'\nNot covered by the reading: {p.beyond}' if p.beyond else ''),
                                     shared=document).text, ('answer',))        # the document is the same for every
                                                                                 # sentence weighed from it
    if not isinstance(answer, dict) or answer.get('answer') not in ('keep', 'outside', 'reread', 'drop'):
        return {'answer': 'keep'}
    if answer['answer'] in ('keep', 'reread') and 'loses' in answer and not str(answer['loses'] or '').strip():
        return {'answer': 'drop', 'why': 'the second reader could not say what a user who relied on it would lose: '
                + str(answer.get('why') or '')}
    if answer['answer'] == 'reread':                # the corrected reading has to be a well-formed one, or the first stands
        again = {**raw, **{k: answer[k] for k in ('effect', 'object', 'rule', 'safeguard', 'beyond') if k in answer}}
        if not check_promise(repo, _as_promise(again)).ok:
            return {'answer': 'keep'}
        answer['reading'] = again
    return answer


def repeats(backend: Backend, kept: list) -> dict:
    """{id: the id of the earlier promise it says again}, as one reader sees it. Only an earlier promise that is not
    itself a repeat can be pointed to; anything else in the answer is ignored."""
    kept = [raw for raw in kept if str(raw.get('effect', '')).lower() != OUTSIDE]   # another edition's promise is not
    if len(kept) < 2:                                                               # this one said again
        return {}
    listing = '\n'.join(f'{raw["id"]} ({raw.get("file")}:{raw.get("line")}): "{raw.get("quote")}"\n    read as: '
                        f'{_as_promise(raw).reading()}' for raw in kept)
    answer = parse_json(backend.open(prompts.SAME, []).send(listing).text, ('repeats',)) or {}
    order = [raw['id'] for raw in kept]
    out = {}
    for r in answer.get('repeats') or []:
        a, b = (str(r.get(k) or '') for k in ('id', 'of')) if isinstance(r, dict) else ('', '')
        if a in order and b in order and order.index(b) < order.index(a) and a not in out and b not in out:
            out[a] = b
    return {a: b for a, b in out.items() if b not in out}


def read_promises(backend: Backend, repo: Repo, limit: int, times: int = 3, weighed: bool = True):
    """Read the documentation `times` times and keep what most readings take to be a promise; then have each reading
    weighed once by a second reader. Which sentences count, and how far they reach, is the least stable judgment in
    the whole check and the cheapest to repeat, so it is the one repeated."""
    chunks, coverage = doc_chunks(repo)
    readings = [_read_once(backend, chunks)]        # the first reading goes ahead, so the others can read the
    with cf.ThreadPoolExecutor(max(1, min(times, 4))) as pool:                       # documents back from the cache
        readings += list(pool.map(lambda _: _read_once(backend, chunks), range(times - 1)))
    more, aside, missed = _read_listed(backend, repo, readings)
    readings[0] = (readings[0][0] + more, readings[0][1] + aside)      # one reading's worth: weighed, not voted in
    coverage['lines_listed_again'] = missed
    valid, rejected = [], []
    for n, (promises, _) in enumerate(readings):
        row = [(raw, check_promise(repo, _as_promise(raw))) for raw in promises]
        rejected += [raw for raw, p in row if not p.ok] if n == 0 else []      # reported once, as rejected by the program
        valid.append([(raw, p) for raw, p in row if p.ok])
    split = tuple(p for row in valid for i, (_, p) in enumerate(row)             # sentences one reading read as two promises
                  if any(_same_text(p, q) and not _same_sentence(p, q, (p,)) for _, q in row[:i]))
    clusters = []                                   # [(first Promise, [(reading number, raw dict, Promise)])]
    for n, row in enumerate(valid):
        for raw, p in row:
            for head, members in clusters:
                if _same_sentence(head, p, split):
                    members.append((n, raw, p))
                    break
            else:
                clusters.append((p, [(n, raw, p)]))
    rank = {f: n for n, f in enumerate(coverage['docs_read'])}        # the README first, as the documents were read

    def place(raw):
        return rank.get(str(raw.get('file')), len(rank)), int(raw.get('line') or 0)
    kept, lone, set_aside = [], [], []              # set_aside: readings the tool itself decided not to check
    for head, members in sorted(clusters, key=lambda c: (rank.get(c[0].file, len(rank)), c[0].line)):
        votes = len({n for n, _, _ in members})
        form = Counter((p.effect, p.rule) for _, _, p in members).most_common(1)[0][0]
        raw = {**next(raw for _, raw, p in members if (p.effect, p.rule) == form), 'votes': f'{votes} of {times}'}
        (kept if votes * 2 > times else lone).append(raw)        # most readings took it as a promise, or only some
    if not weighed:
        set_aside = [(r, f'only {r["votes"]} readings took this sentence as a promise') for r in lone]
    else:                                           # the second reader weighs every candidate; one that only a
        candidates = kept + lone                    # minority read as a promise stays only if it says "keep"
        heads, seen = [], set()                     # one question per document goes first, for the same reason
        for raw in candidates:
            if raw.get('file') not in seen:
                seen.add(raw.get('file'))
                heads.append(raw)
        with cf.ThreadPoolExecutor(4) as pool:
            view = dict(zip(map(id, heads), pool.map(lambda raw: weigh(backend, repo, raw), heads)))
            rest = [raw for raw in candidates if id(raw) not in view]
            view.update(zip(map(id, rest), pool.map(lambda raw: weigh(backend, repo, raw), rest)))
        views = [view[id(raw)] for raw in candidates]
        standing = []
        for raw, view in zip(candidates, views):
            if raw in lone and view['answer'] == 'drop':
                set_aside.append((raw, f'only {raw["votes"]} readings took this sentence as a promise, and a second '
                                       'reader agreed it is not one: ' + str(view.get('why') or '')))
            elif view['answer'] == 'drop':
                set_aside.append((raw, 'a second reader: ' + str(view.get('why') or 'not an assurance to users')))
            elif view['answer'] == 'reread':
                standing.append(view['reading'])
            else:
                standing.append({**raw, **({'effect': OUTSIDE, 'beyond': str(view.get('why') or '')}
                                           if view['answer'] == 'outside' else {})})
        standing.sort(key=place)
        kept = [{**raw, 'id': f'P{n}'} for n, raw in enumerate(standing, 1)]
        again = repeats(backend, kept)              # the same promise said again elsewhere is checked once
        for raw in kept:
            if raw['id'] in again:
                first = next(x for x in kept if x['id'] == again[raw['id']])
                set_aside.append((raw, f'says again what {first.get("file")}:{first.get("line")} promises; checked there'))
        kept = [{**raw, 'id': f'P{n}'} for n, raw in enumerate((x for x in kept if x['id'] not in again), 1)]
    checked, unreadable = [_as_promise(raw) for raw in kept], []
    for u in readings[0][1]:                        # what the reader could not read; a sentence that the vote put
        seen = SimpleNamespace(**{'file': '', 'line': 0, 'quote': '', **u})          # among the checked is not listed
        if not any(_same_text(seen, x) for x in checked + [SimpleNamespace(**v) for v in unreadable]):
            unreadable.append({'quote': seen.quote, 'file': seen.file, 'line': seen.line,
                               'why': u.get('why') or 'could not be read into a checkable form'})
    for raw, why in set_aside:                      # a second reading of a sentence that is checked says which reading
        p = _as_promise(raw)
        if any(_same_text(p, x) for x in checked):
            why = f'the sentence is checked under another reading; this one ({p.reading()}) was set aside: {why}'
        unreadable.append({'quote': raw.get('quote'), 'file': raw.get('file'), 'line': raw.get('line'), 'why': why})
    coverage.update(promises_read=len(kept), readings=times, weighed=weighed)
    for raw in kept[limit:]:                        # read, and over this run's limit: said, not silently dropped
        unreadable.append({'quote': raw.get('quote'), 'file': raw.get('file'), 'line': raw.get('line'),
                           'why': f'read as a promise ({_as_promise(raw).reading()}) but not checked: this run was '
                                  f'limited to {limit} promises'})
    kept = kept[:limit]
    return kept + [{**raw, 'id': f'P{len(kept) + n}'} for n, raw in enumerate(rejected, 1)], unreadable, coverage


# --- fill ---

def _as_promise(p: dict) -> Promise:
    return claims_mod.parse({'promises': [p]}).promises[0]


def _own(surface: Surface) -> Surface:
    return Surface(list(surface.sites), list(surface.tools))      # verify() adds places; keep the shared one clean


def _stamp(pid: str, answer: dict, prefix: str = '', alone: bool = True) -> dict:
    """One promise's share of an answer: the cells that name it (a cell with no promise is its own when the answer is
    for it alone), and the places the answer added, under ids no other conversation can collide with."""
    sites = [dict(s) for s in answer.get('sites') or [] if isinstance(s, dict)]
    rename = {str(s.get('id')): f'{prefix or pid}.{s.get("id") or "C"}' for s in sites}
    for s in sites:
        s['id'] = rename[str(s.get('id'))]
    cells = []
    for c in (c for c in answer.get('cells') or [] if isinstance(c, dict)):
        owner = c.get('promise')
        named = [str(x) for x in owner] if isinstance(owner, list) else ([str(owner)] if owner else [])
        if (named and pid not in named) or (not named and not alone):
            continue
        site = c.get('site')
        site = [rename.get(str(x), x) for x in site] if isinstance(site, list) else rename.get(str(site), site)
        cells.append({**{k: v for k, v in c.items() if k != 'promise'}, 'promise': pid, 'site': site,
                      **({'same_as': rename.get(str(c['same_as']), c['same_as'])} if c.get('same_as') else {})})
    return {'sites': sites, 'cells': cells}


def _problems(repo: Repo, surface: Surface, p: dict, part: dict) -> list:
    """What the program would reject in one promise's answer, in words the model can act on."""
    own = _own(surface)
    claims = verify(repo, own, claims_mod.parse({'promises': [p], **part}))
    out = [f'place {s.id} ({s.file}:{s.line}): {s.problem}' for s in claims.sites if not s.ok]
    for c in claims.cells:
        if c.state == 'unverified':
            out.append(f'cell for {c.site}: {c.problem}')
        out += [f'cell for {c.site}: citation rejected: {a.problem}' for a in c.anchors if a.problem]
    spoken = {c.site for c in claims.cells} | {s.id for c in claims.cells if c.state == 'out' for s in own.under(c.site)}
    promise = claims.promises[0]
    missing = [s for s in own.for_effects(COVERS.get(promise.effect, ()), sure_only=True)
               if s.origin == 'scan' and s.id not in spoken]
    if promise.rule == 'always' and not any(c.scope == 'in' for c in claims.cells):
        out.append('an "always" promise needs at least one cell in scope: the place where the promised thing is due '
                   '(guard "code" where the code carries it out there, "none" where it does not); add that place under '
                   'sites if it is not listed')
    if missing:
        out.append('no cell speaks to: ' + ', '.join(s.id for s in missing[:60])
                   + (f' and {len(missing) - 60} more' if len(missing) > 60 else ''))
    return out


GROUP = 6                                                     # promises filled in one conversation, at most
_KIN = {'send': 'out', 'model': 'out', 'act': 'out'}


def groups_of(promises: list, size: int = GROUP) -> list:
    """Promises about the same kind of effect answer for the same places. Filled in one conversation, the code is
    read once and each place is judged once for all of them, instead of once per promise."""
    by: dict = {}
    for p in promises:
        effect = str(p.get('effect', '')).lower()
        by.setdefault(_KIN.get(effect, effect), []).append(p)
    return [ps[i:i + size] for ps in by.values() for i in range(0, len(ps), size)]


def fill_group(backend: Backend, repo: Repo, surface: Surface, plist: list, steps: int) -> dict:
    """{promise id: its part of the table}, for promises filled together."""
    promises = [_as_promise(p) for p in plist]
    alone = len(promises) == 1
    every = surface.for_effects(sorted({e for pr in promises for e in COVERS[pr.effect]}))
    sites = [s for s in every if s.sure]
    libraries = [s for s in every if s.pointer]
    maybe = len(every) - len(sites) - len(libraries)
    head = ''.join(f'Promise {pr.id} ({pr.file}:{pr.line}):\n"{pr.quote}"\nReading: {pr.reading()}\n'
                   + (f'Not covered by this reading: {pr.beyond}\n' if pr.beyond else '') + ('\n' if not alone else '')
                   for pr in promises)
    user = (head
            + ('' if alone else f'These {len(promises)} promises are about the same kind of effect, so the same places answer '
               'for them. Write the cells for each promise; every cell names its promise ("promise": "P3", or a list '
               'such as ["P3", "P5"] when the same holds for several).\n')
            + f'\nPlaces that answer for {"it" if alone else "them"}:\n{places_text(sites)}\n'
            + (f'\nThe code around these places:\n{around(repo, sites)}\n' if 0 < len(sites) <= LIST_ALL else '')
            + ('\nLibraries the program cannot see inside. Find the calls into them that matter and add those calls as '
               'places of your own; the imports themselves need no cell:\n'
               + '\n'.join(f'{s.where()}  {s.text[:100]}' for s in libraries[:40]) + '\n' if libraries else '')
            + (f'\n{maybe} more calls look as if they might reach an outside service (found by their shape only). They '
               'need no cell, but look at the ones near the subject with the `places` tool, and add a cell for any that '
               'matters.\n' if maybe else '')
            + ('\nTools the project defines for its model:\n' + '\n'.join(describe(t) for t in surface.tools[:60]) + '\n'
               if surface.tools else '')
            + f'\nTop level of the project:\n{repo.ls(".")}')
    ids = ', '.join(pr.id for pr in promises)
    try:
        session, answer = converse(backend, prompts.FILL, user, repo, every, steps, ('cells',))
    except OutOfBudget as e:
        return {pr.id: {'sites': [], 'cells': [], 'error': f'{pr.id}: not checked: {e}'} for pr in promises}
    if not isinstance(answer, dict):
        return {pr.id: {'sites': [], 'cells': [], 'error': f'{pr.id}: the model gave no table'
                        + ('' if alone else f' (filled together with {ids})') + f'; it ended with: {session.last!r}'}
                for pr in promises}

    def share(ans):
        return {pr.id: _stamp(pr.id, ans, promises[0].id, alone) for pr in promises}

    def problems_of(parts, ans):
        found = [x if alone else f'{p["id"]}: {x}' for p in plist for x in _problems(repo, surface, p, parts[p['id']])]
        if not alone:
            nameless = sum(1 for c in ans.get('cells') or [] if isinstance(c, dict) and not c.get('promise'))
            if nameless:
                found.append(f'{nameless} cells name no promise; every cell must say which promise it is for')
        return found
    parts = share(answer)
    problems = problems_of(parts, answer)
    repaired = 0
    if problems and not (backend.usage.limit and backend.usage.total() >= backend.usage.limit):
        reply = session.send(prompts.REPAIR.format(problems='\n'.join(f'- {x}' for x in problems[:40])))   # one chance
        for _ in range(steps // 2):
            if not reply.calls:
                break
            reply = session.send(results=[(c.id, run_tool(repo, every, c.name, c.args)[:9000]) for c in reply.calls])
        again = parse_json(reply.text, ('cells',))
        if isinstance(again, dict) and again.get('cells'):
            parts = share(again)
        repaired = len(problems)
    group = [pr.id for pr in promises]
    return {pid: {**part, 'session': session, 'every': every, 'group': group, 'prefix': promises[0].id,
                  **({'repaired': repaired} if repaired else {})} for pid, part in parts.items()}


def fill(backend: Backend, repo: Repo, surface: Surface, p: dict, steps: int) -> dict:
    """One promise on its own: the table for it."""
    return fill_group(backend, repo, surface, [p], steps)[_as_promise(p).id]


def take_back(backend: Backend, repo: Repo, part: dict, pid: str, finds: list, steps: int, surface=None) -> dict:
    """The second look objected: it found a place the table does not have in scope, or it says the promise does not
    cover a place the table calls open. Hand the objection back to the first reader, in the same conversation: it
    changes its table, or says exactly why not. Either way both views end up on record."""
    session, every = part.get('session'), part.get('every') or []
    if session is None:
        return part
    places = [k for k in finds if not k['site']]
    scope = [k for k in finds if k['site']]
    message = ''
    if places:
        message += prompts.TAKE_BACK.format(found='\n'.join(
            f'- {a.get("file")}:{a.get("line")}  `{str(a.get("quote", ""))[:120]}`: {k["why"][:400]}'
            for k in places for a in k['anchors'][:1]))
    if scope:
        where = {k['site']: (surface.get(k['site']).where() if surface and surface.get(k['site']) else k['site']) for k in scope}
        message += ('\n\n' if message else '') + prompts.NOT_COVERED.format(found='\n'.join(
            f'- {k["site"]} ({where[k["site"]]}): {k["why"][:400]}' for k in scope))
    group = part.get('group') or [pid]
    if len(group) > 1:
        message = (f'This is about promise {pid} only.\n' + message
                   + f'\nOutput the JSON for promise {pid} only: its places and its cells.')
    try:
        backend.usage.check()
        reply = session.send(message)
        for _ in range(steps // 2):
            if not reply.calls:
                break
            backend.usage.check()
            reply = session.send(results=[(c.id, run_tool(repo, every, c.name, c.args)[:9000]) for c in reply.calls])
    except OutOfBudget:
        return part
    again = parse_json(reply.text, ('cells',))
    if isinstance(again, dict) and again.get('cells'):
        mine = _stamp(pid, again, part.get('prefix') or pid, True)
        return {**part, **mine, 'took_back': len(finds)}
    return part


# --- look ---

def look(backend: Backend, repo: Repo, surface: Surface, promise: Promise, item: dict, steps: int) -> dict:
    sites = surface.for_effects(COVERS[promise.effect])
    head = (f'Promise ({promise.file}:{promise.line}):\n"{promise.quote}"\nReading: {promise.reading()}\n\n')
    if item['site'] and not surface.get(item['site']):      # a place a search found: the third reader decides
        f, line = item['where'].rsplit(':', 1)
        code = '\n'.join(f'{i}: {t}' for i, t in repo.snippet(f, int(line), 3, 3))
        ask = (f'The place: {item["where"]}\n{code}\nOne reader says the promise can break here; another says it '
               'cannot. Is there a guard at this place, or does the promise not cover it?')
    elif item['site']:
        s = surface.get(item['site'])
        ask = f'The place: {describe(s)}\nIs there a guard at this place that the first reader missed?'
    else:
        ask = ('Places already examined:\n' + ('\n'.join(item['listed']) or '(none)')
               + '\nIs there a different place where this promise could break?')
    system, key = (prompts.LOOK_GUARD, 'guard') if item['site'] else (prompts.LOOK_PLACE, 'another_place')
    head += f'In the documentation the sentence stands like this:\n{_context(repo, promise)}\n\n' if item['site'] else ''
    _, answer = converse(backend, system, head + ask + f'\n\nTop level of the project:\n{repo.ls(".")}', repo, sites, steps,
                         (key,))
    if not isinstance(answer, dict) or key not in answer:
        return None                                 # no second look happened; the program must not count one
    return {'promise': promise.id, 'site': item['site'], 'found': answer[key] is True,
            'covered': answer.get('covered') is not False,
            'why': str(answer.get('why') or ''), 'anchors': answer.get('anchors') or []}


def _context(repo: Repo, promise: Promise, margin: int = 4) -> str:
    return '\n'.join(f'{i}: {text}' for i, text in repo.snippet(promise.file, promise.line, margin, margin))


LOOK_BATCH = 8                                       # open places of one promise looked at in one conversation


def look_many(backend: Backend, repo: Repo, surface: Surface, promise: Promise, items: list, steps: int) -> list:
    """The second look at several places of one promise, in one conversation. Each place comes with the code of
    the function it sits in, so the reader starts from the evidence; for each, one closed question."""
    sites = surface.for_effects(COVERS[promise.effect])
    blocks = []
    for item in items:
        s = surface.get(item['site'])
        where = s.where() if s else item['where']
        f, line = where.rsplit(':', 1)
        lines = repo.lines(f) or []
        first, last = body_at(lines, int(line)) if lines and 0 < int(line) <= len(lines) else (0, 0)
        lo, hi = (first, min(last, first + 59)) if first else (max(1, int(line) - 6), int(line) + 6)
        code = '\n'.join(f'{i}: {t}' for i, t in repo.snippet(f, lo, 0, hi - lo))
        name = item['site']
        claim = ('the first reader says this check stops the breach here: ' + '; '.join(item.get('guard') or [])
                 + ('; it is said to stop it at these places too, and a way around at any of them counts: '
                    + ', '.join(item['also']) if item.get('also') else '')
                 if item.get('kind') == 'guard' else 'the first reader says nothing stands in the way here')
        blocks.append(f'--- {name}: {describe(s) if s else where + " (a place a search found)"}\n{claim}\n{code}')
    ask = ('The places, each with the code of the function it sits in:\n' + '\n\n'.join(blocks)
           + '\n\nFor each place, check what the first reader concluded there, as the instructions say.')
    head = (f'Promise ({promise.file}:{promise.line}):\n"{promise.quote}"\nReading: {promise.reading()}\n\n'
            f'In the documentation the sentence stands like this:\n{_context(repo, promise)}\n\n')
    _, answer = converse(backend, prompts.LOOK_GUARDS, head + ask, repo, sites, steps, ('places',))
    out = []
    wanted = {i['site'] for i in items}
    for a in (answer or {}).get('places') or []:
        kind = next((i.get('kind') for i in items if i['site'] == str((a or {}).get('site'))), 'open') if isinstance(a, dict) else ''
        answered = 'way_around' in a if kind == 'guard' else 'guard' in a if isinstance(a, dict) else False
        if isinstance(a, dict) and str(a.get('site')) in wanted and answered:
            wanted.discard(str(a.get('site')))
            found = a.get('way_around') is True if kind == 'guard' else a.get('guard') is True
            out.append({'promise': promise.id, 'site': str(a['site']), 'found': found,
                        'covered': kind == 'guard' or a.get('covered') is not False, 'why': str(a.get('why') or ''),
                        'anchors': a.get('anchors') or []})
    return out                                      # a place left unanswered has had no second look


def _looks_or_none(backend, repo, surface, promise, items, steps) -> list:
    try:
        if len(items) == 1 and items[0].get('kind') != 'guard':
            k = look(backend, repo, surface, promise, items[0], steps)
            return [k] if k else []
        return look_many(backend, repo, surface, promise, items, steps)
    except OutOfBudget:
        return []


def _look_or_none(backend, repo, surface, promise, item, steps):
    try:
        return look(backend, repo, surface, promise, item, steps)
    except OutOfBudget:
        return None


# --- the whole run ---

def _assemble(doc: dict, parts: dict) -> None:
    seen: dict = {}                                 # promises filled together share the places they added
    for part in parts.values():
        for s in part['sites']:
            seen.setdefault(s.get('id'), s)
    doc['sites'] = list(seen.values())
    doc['cells'] = [c for part in parts.values() for c in part['cells']]


def _look_stage(backend: Backend, repo: Repo, surface: Surface, doc: dict, parts: dict, workers: int, steps: int,
                look_steps: int, log, already=()) -> tuple:
    """Everything after the table is filled: the second looks, the one hand-back to the first reader where the second
    objected, and the third look where two still disagree. Works on `doc` in place, from whatever looks it already
    has; a promise in `already` has had its hand-back and does not get another. Returns ({promise: the objections
    that went back}, [what did not happen])."""
    missed, finds = 0, {}

    def second_looks(pool) -> int:
        own = _own(surface)
        claims = verify(repo, own, claims_mod.parse(doc))
        by_id = {p.id: p for p in claims.promises}
        todo = pending_looks(own, claims)
        at: dict = {}                               # the places of one promise to look at again go together
        for item in (i for i in todo if i['site']):
            at.setdefault(item['promise'], []).append(item)
        jobs = [[i] for i in todo if not i['site']] + [items[i:i + LOOK_BATCH] for items in at.values()
                                                      for i in range(0, len(items), LOOK_BATCH)]
        done = [k for got in pool.map(lambda items: _looks_or_none(backend, repo, own, by_id[items[0]['promise']],
                                                                    items, look_steps), jobs) for k in got]
        doc['looks'] += done
        return len(todo) - len(done)

    with cf.ThreadPoolExecutor(max(1, workers)) as pool:
        missed += second_looks(pool)
        log(f'table filled; {len(doc["looks"])} second looks done')

        # A place the second look found, and the table does not have in scope, goes back to the first reader once.
        own = _own(surface)
        claims = verify(repo, own, claims_mod.parse(doc))
        for raw, checked in zip(doc['looks'], claims.looks):
            objects = checked.stands if not raw['site'] else (checked.stands and not checked.covered)
            if (objects and raw['promise'] in parts and raw['promise'] not in already
                    and not str(raw['site']).startswith('find:')):
                finds.setdefault(raw['promise'], []).append(raw)
        if finds:
            log(f'{len(finds)} promises go back to the first reader: the second look objected')
            for pid, part in zip(finds, pool.map(
                    lambda pid: take_back(backend, repo, parts[pid], pid, finds[pid], steps, own), list(finds))):
                parts[pid] = part
            _assemble(doc, parts)
            taken = {(k['promise'], k['site']) for ks in finds.values() for k in ks}
            doc['looks'] = [k for k in doc['looks'] if (k['promise'], k['site']) not in taken]   # those looks are redone
            missed += second_looks(pool)
        missed += second_looks(pool)                # where the first and second readers still disagree: a third
        missed += second_looks(pool)                # the checks of a promise whose open places were all outvoted
    return finds, ([f'{missed} second looks did not happen (no answer, or out of budget)'] if missed else [])


def resume(backend: Backend, root, doc: dict, workers: int = 4, steps: int = 24, look_steps: int = 14,
           log=lambda s: None, max_tokens: int = 0) -> dict:
    """Carry on from a table that is filled but not looked at twice everywhere: a run that stopped at its token
    ceiling or was interrupted. Nothing is read or filled again; only the looks the table still lacks are done."""
    t0 = time.time()
    backend.usage.limit = max_tokens
    repo = Repo(root)
    surface = scan(repo)
    def named(cells):
        out = set()
        for c in cells:
            site = c.get('site')
            out |= {str(x) for x in (site if isinstance(site, list) else [site])} | {str(c.get('same_as') or '')}
        return out
    parts = {}
    for p in (p for p in doc.get('promises') or [] if p.get('id')):
        cells = [c for c in doc.get('cells') or [] if c.get('promise') == p['id']]
        ids = named(cells)
        parts[p['id']] = {'sites': [s for s in doc.get('sites') or [] if str(s.get('id')) in ids], 'cells': cells}
    parts = {pid: part for pid, part in parts.items() if part['cells']}
    doc.setdefault('looks', [])
    before = len(doc['looks'])
    meta = doc.setdefault('meta', {})
    finds, late = _look_stage(backend, repo, surface, doc, parts, workers, steps, look_steps, log,
                              already=set(meta.get('taken_back') or []))
    meta['taken_back'] = sorted(set(meta.get('taken_back') or []) | set(finds))
    meta['errors'] = [e for e in meta.get('errors') or [] if 'second looks did not happen' not in e] + late
    meta.setdefault('resumed', []).append({'source': SOURCE, 'model': backend.model, 'looks_added': len(doc['looks']) - before,
                                           'taken_back': sorted(finds), 'seconds': round(time.time() - t0, 1),
                                           'usage': backend.usage.snapshot()})
    return doc


def check(backend: Backend, root, max_promises: int = 20, workers: int = 4, steps: int = 24, look_steps: int = 14,
          log=lambda s: None, max_tokens: int = 0, readings: int = 3, reader: Backend = None) -> dict:
    """Run the three jobs on a project and return the claims, ready for settle.verify and settle.settle.
    max_tokens, when set, is a ceiling on all tokens in and out; what is unfinished when it is reached stays unsettled.
    reader, when given, is a second model used only to read and weigh the promises: that step takes few tokens and
    most of the judgment, so it is where a stronger model pays."""
    t0 = time.time()
    backend.usage.limit = max_tokens
    repo = Repo(root)
    surface = scan(repo)
    log(f'{len(repo.files)} files, {len(surface.sites)} places where the project touches the world')

    promises, unreadable, coverage = read_promises(reader or backend, repo, max_promises, readings)
    stage = {'read': (reader or backend).usage.snapshot()}
    standing = [p for p in promises if check_promise(repo, _as_promise(p)).ok]
    to_fill = [p for p in standing if str(p.get('effect', '')).lower() != OUTSIDE]
    log(f'{coverage["promises_read"]} promises read from {len(coverage["docs_read"])} documentation files '
        f'(kept when most of {readings} readings agree); '
        f'{len(standing)} stand, {len(to_fill)} to check against the code')

    doc = {'promises': promises, 'unreadable': unreadable, 'sites': [], 'cells': [], 'looks': []}
    groups = groups_of(to_fill)
    log(f'{len(to_fill)} promises filled in {len(groups)} conversations')
    parts = {}
    with cf.ThreadPoolExecutor(max(1, workers)) as pool:
        for got in pool.map(lambda g: fill_group(backend, repo, surface, g, steps), groups):
            parts.update(got)
    errors = [part['error'] for part in parts.values() if part.get('error')]
    _assemble(doc, parts)
    stage['fill'] = backend.usage.snapshot()
    finds, late = _look_stage(backend, repo, surface, doc, parts, workers, steps, look_steps, log)
    errors += late
    stage['look'] = backend.usage.snapshot()

    # 'prompts' hashes READ, FILL, LOOK_GUARD, LOOK_PLACE, REPAIR and TAKE_BACK only (not WEIGH, SAME, LOOK_GUARDS,
    # NOT_COVERED, OUT_OF_STEPS, ONLY_JSON or the tool definitions); 'source' covers every prompt, as prompts.py is one
    # of the files it hashes.
    doc['meta'] = {'filled_by': f'by shijinshi {__version__} with {backend.model}', 'engine': __version__,
                   'source': SOURCE,
                   'taken_back': sorted(finds), 'readings': readings,
                   'prompts': hashlib.sha1('\0'.join((prompts.READ, prompts.FILL, prompts.LOOK_GUARD, prompts.LOOK_PLACE,
                                                      prompts.REPAIR, prompts.TAKE_BACK)).encode()).hexdigest()[:10],
                   'model': backend.model, 'backend': backend.name, 'seconds': round(time.time() - t0, 1),
                   **({'reader': reader.model, 'reader_usage': reader.usage.snapshot()} if reader else {}),
                   'usage': backend.usage.snapshot(), 'usage_after_stage': stage, 'coverage': coverage,
                   'promises_over_limit': max(0, coverage['promises_read'] - max_promises), 'errors': errors}
    return doc
