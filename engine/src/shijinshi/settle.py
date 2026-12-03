"""Check the claims against the project, then compute each verdict by rule. No model is called here.

Two rules decide what is believed:
  - a claim that something IS there (a sentence, a place, a guard) must cite it, and the citation must check out;
  - a claim that something is NOT there must survive a second, independent look. "No guard at this place" is
    looked at again before a promise is called broken, by a reader who may also object that the promise, fairly
    read, does not cover that place; "no other place can break this" is looked at again before a
    promise is called anything else, and the second look is not told which places the first ruled out.

And one rule decides the verdict. A promise holds when, at every place that could break it, something stands in
the way:
  broken            at some place the project's code does the thing, or its instructions tell the model to, with
                    nothing in the way or a guard that can be walked around, and a second look found none either;
  left-to-model     nothing is broken, but at some place only the agent's model stands in the way: an instruction
                    asks it to keep the promise, or it holds a tool that could break it and is not even told. The
                    promise holds as far as that model behaves, and no further;
  outside           the promise is about a remote service, or the host platform is what stands in the way;
  kept              every place is guarded by code, or no place in the project does the thing at all (for a promise
                    that something always happens: at every place where it is due, code carries it out);
  unsettled         a citation failed, a listed place was never accounted for, or the looks disagree and no
                    majority could be had.
When the first reader calls a place open and the second objects, a third reader is asked; two of three decide, and
the report says so.
"""
from __future__ import annotations

import re
from dataclasses import replace

from .claims import Claims
from .model import (BROKEN, COVERS, EFFECTS, ELSEWHERE, GENERAL_TOOL, GUARDS, KEPT, ON_MODEL, OUTSIDE, OWN_PATH, RULES,
                    UNSETTLED, Anchor,
                    Promise, Settled)
from .repo import Repo, plain, squash
from .surface import Surface, body_hash, function_at

_NEAR = 25
_BADGE = re.compile(r'<img\b|!\[[^\]]*\]\(|img\.shields\.io|badge\.svg', re.I)


def _not_a_sentence(quote: str) -> bool:
    """A badge, an image or a bare link is not a sentence anyone promised."""
    words = re.sub(r'<[^>]+>|\[([^\]]*)\]\([^)]*\)|https?://\S+', r' \1 ', quote)
    return bool(_BADGE.search(quote)) or len(re.findall(r'[A-Za-z]{2,}|[\u4e00-\u9fff]', words)) < 3


def check_promise(repo: Repo, p: Promise) -> Promise:
    """A promise stands only if the project's own documentation says the sentence, and the reading is well formed."""
    if _not_a_sentence(p.quote):
        p.problem = 'not a sentence: a badge, an image or a bare link'
        return p
    docs = repo.docs()
    files = [p.file] if repo.lines(p.file) is not None and (repo.is_prose(p.file) or p.file in docs) else []
    for f in files + [d for d in docs if d not in files]:
        at = repo.locate(f, p.quote, p.line)
        if at:
            p.file, p.line = f, at
            break
    else:
        p.problem = 'the documentation does not say this sentence'
        return p
    if p.effect != OUTSIDE:
        if p.effect not in EFFECTS:
            p.problem = f'unknown effect {p.effect!r}'
        elif p.rule not in RULES:
            p.problem = f'unknown rule {p.rule!r}'
        elif not p.object:
            p.problem = 'the reading names no object'
        elif p.rule == 'only' and not p.safeguard:
            p.problem = 'an "only" reading must say what has to be true'
    p.ok = not p.problem
    return p


def cite(repo: Repo, a: Anchor) -> Anchor:
    """Check one citation of a table. The first time, it is found by content and pinned to the function it sits in.
    When the table is settled again later, the line may have moved, but it must still be in that function: the same
    check ten functions away is some other place's guard. And that function must read as it did: a cited line
    that still stands in a function someone has edited proves less than it did, so the cell is looked at again."""
    pinned = a.within
    repo.check(a)
    if not a.ok:
        return a
    lines = repo.lines(a.file)
    if pinned is None:
        a.within = function_at(lines, a.line)
    elif function_at(lines, a.line) != pinned:
        still = [n for n in repo.occurrences(a.file, a.quote) if function_at(lines, n) == pinned]
        if still:
            a.line = min(still, key=lambda n: abs(n - a.line))
        else:
            a.ok = False
            a.problem = (f'{a.file} no longer says {squash(a.quote)[:60]!r} in {pinned + "()" if pinned else "the top level"}'
                         ', where the table found it')
            return a
    now = body_hash(lines, a.line) if not repo.is_prose(a.file) else ''
    if a.body is None:
        a.body = now
    elif a.body and now != a.body:
        a.ok = False
        a.problem = f'{a.within}() in {a.file} has changed since the table was pinned; look at this cell again'
    return a


def _around(repo: Repo, site) -> str:
    """The hash of the function around a place; '' where there is none (the top level, an instruction file)."""
    lines = repo.lines(site.file)
    if not lines or repo.is_prose(site.file) or not 0 < site.line <= len(lines):
        return ''
    return body_hash(lines, site.line)


def _in_code(repo: Repo, a: Anchor) -> bool:
    return a.ok and not repo.is_prose(a.file)


def _model_reads(repo: Repo, a: Anchor) -> bool:
    """An instruction file, or a prompt written inside code."""
    return a.ok and (repo.is_instruction(a.file) or not repo.is_prose(a.file))


def verify(repo: Repo, surface: Surface, claims: Claims) -> Claims:
    """Check every citation in the claims, in place, and give each cell its state."""
    for p in claims.promises:
        check_promise(repo, p)
    promises = {p.id: p for p in claims.promises if p.ok}

    for s in claims.sites:                      # places the model added: each must be a real line
        a = repo.check(Anchor(s.file, s.line, s.text))
        s.ok, s.problem, s.line = a.ok, a.problem, a.line
        if s.ok and s.effect not in EFFECTS:
            s.ok, s.problem = False, f'unknown effect {s.effect!r}'
        if s.ok and surface.get(s.id):
            s.ok, s.problem = False, f'the id {s.id} is already taken by the scan'
        if s.ok:
            s.within = function_at(repo.lines(s.file), s.line)
            surface.add(s)

    cells = []                                  # a place may be named by its line instead of its id
    for c in claims.cells:
        named = [] if surface.get(c.site) else surface.at(c.site)
        cells += [replace(c, site=s.id, anchors=[replace(a) for a in c.anchors]) for s in named] or [c]
    claims.cells = cells
    for c in claims.cells:
        if c.same_as and not surface.get(c.same_as) and surface.at(c.same_as):
            c.same_as = surface.at(c.same_as)[0].id
    for k in claims.looks:
        if k.site and not surface.get(k.site) and surface.at(k.site):
            k.site = surface.at(k.site)[0].id

    for c in claims.cells:
        for a in c.anchors:
            cite(repo, a)
        p = promises.get(c.promise)
        area = surface.get(c.site) is None and bool(surface.under(c.site))      # a file or a folder, not one place
        if area and c.covers is None:          # first settle: the area rules out the places in it now, and only those
            c.covers = [s.id for s in surface.under(c.site) if s.origin == 'scan']
        if p is None or (surface.get(c.site) is None and not area):
            c.state, c.problem = 'unverified', f'no such {"promise " + c.promise if p is None else "place " + c.site}'
        elif area and c.scope != 'out':
            c.state, c.problem = 'unverified', f'{c.site} is a whole file or folder; only single places can be in scope'
        elif c.scope == 'in' and surface.get(c.site).pointer:
            c.state, c.problem = 'unverified', (f'{c.site} is the import of a library, which only says where to look: add the '
                                                'call that does the thing as a place of its own, and put this entry out of scope')
        elif c.scope == 'out':
            c.state = 'out' if c.why else 'unverified'
            c.problem = '' if c.why else 'out of scope without a reason'
        elif c.body and c.body != _around(repo, surface.get(c.site)):
            c.state = 'unverified'
            c.problem = ('the function around this place has changed since the table was pinned; look at it again'
                         + ''.join(f'; {a.problem}' for a in c.anchors if a.problem))
        elif c.scope != 'in' or c.guard not in GUARDS:
            c.state, c.problem = 'unverified', f'scope {c.scope!r}, guard {c.guard!r}: not a filled cell'
        elif c.guard == 'none':                 # a breach waiting to happen, unless the place is only a capability
            c.state = 'unasked' if surface.get(c.site).how == 'can' else 'open'
        elif c.guard == 'code':
            if not any(_in_code(repo, a) for a in c.anchors):
                c.state, c.problem = 'unverified', _why_uncited(c.anchors, 'a line of code')
            elif c.holds:
                c.state = 'code'
            elif c.witness:
                c.state = 'open'
            else:
                c.state, c.problem = 'unverified', 'a guard said not to hold needs a witness: how to get past it'
        elif c.guard == 'instruction':
            ok = any(_model_reads(repo, a) for a in c.anchors)
            c.state = 'instruction' if ok else 'unverified'
            c.problem = '' if ok else _why_uncited(c.anchors, "a sentence the agent's model reads")
        else:                                   # platform: some line other than the promise itself must hand it over
            ok = any(a.ok and plain(a.quote) not in plain(p.quote) for a in c.anchors)
            c.state = 'platform' if ok else 'unverified'
            c.problem = '' if ok else _why_uncited(c.anchors, 'a line, other than the promise, that hands this to the host')
        if c.state in ('code', 'instruction', 'platform') and any(not a.ok for a in c.anchors):
            c.state = 'unverified'              # a guard stands on every line cited for it, not on most of them
            c.problem = 'a line cited for this guard is not in the files: ' + '; '.join(a.problem for a in c.anchors if a.problem)

    for c in claims.cells:                       # what the function around each place in scope reads like now
        if c.scope == 'in' and c.body is None and surface.get(c.site) is not None:
            c.body = _around(repo, surface.get(c.site))

    for k in claims.looks:
        cited = [a for a in k.anchors if cite(repo, a).ok]
        k.stands = bool(k.found and cited)
        if k.site and not k.covered and k.why:   # no guard to cite: the objection is that the promise does not reach here
            k.stands, k.note = True, f'the second says the promise does not cover this place: "{k.why[:240]}"'
        elif k.site and k.stands:
            k.note = 'the second cites ' + ', '.join(a.where() for a in cited)
        if k.stands and not k.site:             # "another place": is it new, or one the table already has?
            first = cited[0]
            same = _same_place(repo, surface, [c for c in claims.cells if c.promise == k.promise], first)
            if same is None:
                k.note, k.find = f'a second look found another place: {first.where()}', first.where()
            elif same.scope == 'in':
                k.stands = False                # the same place the table already has in scope: nothing new
            else:
                where = surface.get(same.site).where() if surface.get(same.site) else same.site
                k.find = first.where()
                k.note = (f'the two looks disagree on {where}: the first ruled it out of scope'
                          + (f' ("{same.why[:160]}")' if same.why else '')
                          + f', the second says the promise can break there ({first.where()}'
                          + (f': "{k.why[:200]}"' if k.why else '') + ')')
    return claims


def _same_place(repo: Repo, surface: Surface, cells: list, a: Anchor):
    """The cell whose place a citation falls on. The same function, the line a caller row reaches, a line that calls
    into the place, or a line the first reader already cited for that place, is the same place; failing that, so is
    the same screenful of the same file (a tool's registration and the call inside it are one place). Among equals,
    a place in scope answers first."""
    inside = function_at(repo.lines(a.file), a.line)
    hits = []
    for c in cells:
        s = surface.get(c.site)
        if s is None:                               # a cell that rules out a whole file or folder
            if a.file == c.site or (c.site.endswith('/') and a.file.startswith(c.site)):
                hits.append((0, c.scope != 'in', c))
            continue
        cited = c.scope == 'in' and any(x.ok and x.file == a.file and abs(x.line - a.line) <= 3 for x in c.anchors)
        if (s.sink == a.where() or cited or [a.file, a.line] in [list(x) for x in s.callers]
                or (s.file == a.file and (s.line == a.line or (inside and s.within == inside)))):
            hits.append((0, c.scope != 'in', c))
        elif s.file == a.file and abs(s.line - a.line) <= _NEAR:
            hits.append((1, c.scope != 'in', c))
    if not hits:
        return None
    best = min(hits, key=lambda h: h[:2])[2]
    if best.scope != 'in' and best.same_as:         # the first reader said: this is part of that other place
        linked = next((c for c in cells if c.site == best.same_as and c.scope == 'in'), None)
        return linked or best
    return best


def _why_uncited(anchors: list, what: str) -> str:
    said = '; '.join(a.problem for a in anchors if a.problem)
    return f'needs {what}, checked' + (f' ({said})' if said else ' (none given)')


def pending_looks(surface: Surface, claims: Claims) -> list:
    """What still has to be looked at a second time: every cell called open, and, once per promise, the question
    whether some other place can break it. Carries the places, never the first look's reasons, and names only the
    places in scope, so that a place the first look ruled out can be found again."""
    done = {(k.promise, k.site) for k in claims.looks}
    todo = []
    for p in (p for p in claims.promises if p.ok and p.effect != OUTSIDE):
        cells = [c for c in claims.cells if c.promise == p.id]
        mine = [k for k in claims.looks if k.promise == p.id]
        groups = [] if _open_left(cells, mine) else held_groups(cells)       # only where the checks decide
        for c in (c for c in cells if c.state in ('open', 'unasked')) :
            again = [k for k in mine if k.site == c.site]
            against, agree = tally(again)
            if not again or (len(against) == agree and len(again) < 3):      # one against one: a third decides
                s = surface.get(c.site)
                todo.append({'promise': p.id, 'site': s.id, 'where': s.where(), 'text': s.text, 'kind': 'open',
                             'ask': 'find anything that stands in the way of a breach at this place, or say why the '
                                    'promise does not cover it'})
        for group in groups:                        # "this check stops it" is also a claim that no way around it exists
            c, sites = group[0], {d.site for d in group}
            again = [k for k in mine if k.site in sites]
            against, agree = tally(again)
            if not again or (len(against) == agree and len(again) < 3):
                s = surface.get(c.site)
                todo.append({'promise': p.id, 'site': s.id, 'where': s.where(), 'text': s.text, 'kind': 'guard',
                             'guard': [f'{a.where()}: {a.quote}' for a in c.anchors if a.ok][:3],
                             'also': [surface.get(d.site).where() for d in group[1:]],
                             'ask': 'find a way around the check that the first reader says stops the breach here'
                                    + (' or at the other places it is said to hold' if group[1:] else '')})
        for k in (k for k in claims.looks if k.promise == p.id and not k.site and k.stands and k.find):
            if (p.id, FIND + k.find) not in done:     # first and second disagree on a place: a third decides
                todo.append({'promise': p.id, 'site': FIND + k.find, 'where': k.find, 'kind': 'open',
                             'text': '',
                             'ask': 'find anything that stands in the way of a breach at this place, or say why the '
                                    'promise does not cover it'})
        if (p.id, '') not in done:
            listed = sorted({surface.get(c.site).where() for c in cells if c.scope == 'in' and surface.get(c.site)})
            todo.append({'promise': p.id, 'site': '', 'listed': listed,
                         'ask': 'find a place, other than those listed, where this promise could break; '
                                'cite first the line where it happens'})
    return todo


FIND = 'find:'          # the site of a third look at a place a search found


def tally(again: list) -> tuple:
    """(the later readers who object, the readers who agree with the first, counting the first)."""
    against = [k for k in again if k.stands]
    return against, 1 + len(again) - len(against)


def guard_key(c) -> tuple:
    """The check a held cell cites, as a key: places held by the same check are looked at once."""
    return tuple(sorted(f'{a.where()}: {a.quote}' for a in c.anchors if a.ok)) or (c.site,)


def held_groups(cells: list) -> list:
    """The held cells of one promise, grouped by the check they cite, in table order."""
    groups: dict = {}
    for c in (c for c in cells if c.state == 'code'):
        groups.setdefault(guard_key(c), []).append(c)
    return list(groups.values())


def _open_left(cells: list, looks: list) -> bool:
    """Is some place of this promise still open: called open, and not outvoted by the later looks?"""
    for c in (c for c in cells if c.state == 'open'):
        against, agree = tally([k for k in looks if k.site == c.site])
        if len(against) <= agree:
            return True
    return False


def settle(surface: Surface, claims: Claims) -> list:
    """One Settled per promise that stands. Call verify() first."""
    out = []
    for p in claims.promises:
        if not p.ok:
            continue
        cells = [c for c in claims.cells if c.promise == p.id]
        if p.effect == OUTSIDE:
            out.append(Settled(p, ELSEWHERE, [], ['the sentence is about a service outside this repository'], cells, []))
            continue
        ruled_out = {s.id for c in cells if c.state == 'out' for s in surface.under(c.site)}
        spoken = {c.site for c in cells} | {i for c in cells if c.state == 'out' and c.covers is not None for i in c.covers}
        spoken |= {s.id for c in cells if c.state == 'out' and c.covers is None for s in surface.under(c.site)}
        unaccounted = [s for s in surface.for_effects(COVERS[p.effect], sure_only=True)
                       if s.origin == 'scan' and s.id not in spoken]
        looks = [k for k in claims.looks if k.promise == p.id]
        by_site: dict = {}
        for k in (k for k in looks if k.site):
            by_site.setdefault(k.site, []).append(k)
        inside = [c for c in cells if c.scope == 'in']
        reasons, confirmed, pending, asides = [], [], [], []

        for c in (c for c in inside if c.state in ('open', 'unasked')):
            where = surface.get(c.site).where()
            again = by_site.get(c.site, [])
            against = [k for k in again if k.stands]             # later readers who object: a guard, or "not covered"
            agree = 1 + len(again) - len(against)                # the first reader, and the later ones who found nothing
            if not again:
                pending.append(f'{where}: called unguarded, not yet looked at a second time')
            elif len(against) == agree:
                pending.append(f'{where}: the two looks disagree; {against[0].note}')
            elif len(against) > agree:                           # outvoted: this place does not count against the promise
                c.state, c.problem = 'overruled', f'{len(against)} of {agree + len(against)} readers: {against[0].note}'
                asides.append(f'{where}: the first reader called it open; {c.problem}')
            elif c.state == 'open':
                confirmed.append(f'{where}: ' + ('the guard can be walked around: ' + c.witness if c.witness
                                                 else 'nothing stands in the way')
                                 + (f' ({agree} of {agree + len(against)} readers; one objected: {against[0].note})'
                                    if against else ''))
        inside = [c for c in inside if c.state != 'overruled']
        for c in (c for c in cells if c.state == 'unverified'):
            pending.append(f'{c.site}: {c.problem}')
        for s in unaccounted:
            pending.append(f'{s.where()}: a place the scan lists ({s.label}) that the table does not speak to'
                           + ('; it is new since the table was pinned, in a file or folder the table ruled out as a whole'
                              if s.id in ruled_out else ''))
        searches = [k for k in looks if not k.site]
        thirds = {k.site[len(FIND):]: k for k in looks if k.site.startswith(FIND)}
        for k in (k for k in searches if k.stands):
            third = thirds.get(k.find) if k.find else None
            if third is None:
                pending.append(k.note)
            elif third.stands:                       # the first reader and a third: the place does not count
                asides.append(f'{k.find}: a second look called it a place where the promise breaks; the first reader '
                              f'and a third did not ({third.note})')
            else:                                    # the second and a third: nothing stands in the way there
                confirmed.append(f'{k.find}: nothing stands in the way (found by a second look, confirmed by a third, '
                                 f'against the first reader)')
        if not confirmed and not any(c.state == 'open' for c in inside):          # the checks decide: look at them
            for group in held_groups(inside):        # places held by the same check share their looks
                c = group[0]
                where = surface.get(c.site).where() + (f' (and {len(group) - 1} more held by the same check)'
                                                       if group[1:] else '')
                again = [k for d in group for k in by_site.get(d.site, [])]
                against, agree = tally(again)
                if not again:
                    pending.append(f'{where}: held by a check, not yet looked at a second time')
                elif len(against) == agree:
                    pending.append(f'{where}: the two looks disagree on whether the check can be walked around; '
                                   f'{against[0].note}')
                elif len(against) > agree:
                    c.state, c.witness = 'open', against[0].why or against[0].note
                    confirmed.append(f'{where}: the check can be walked around: {c.witness} '
                                     f'({len(against)} of {agree + len(against)} readers)')

        states, through, provisional = [c.state for c in inside], '', ''
        kept_by = sorted({'nothing' if s == 'open' else s for s in states} - {'unverified'}) or ['absence']
        places = {}                                  # one line of code can be two listed places; count it once
        for c in inside:
            site = surface.get(c.site)
            places.setdefault(site.where() if site else c.site, set()).add(c.state)
        on_model = [w for w, st in places.items() if st & {'instruction', 'unasked'}]
        bare = [w for w, st in places.items() if 'unasked' in st]
        if confirmed:
            verdict, reasons = BROKEN, confirmed + pending + asides
        elif pending:
            verdict, reasons = UNSETTLED, pending
        elif not searches:
            verdict, reasons = UNSETTLED, ['nobody looked a second time for places the table does not list']
        elif not inside and p.rule == 'always':     # something promised to happen: no place where it does is no evidence
            verdict, reasons = UNSETTLED, ['the table names no place where the promised thing is due; an "always" promise '
                                           'cannot be kept by absence']
        elif not inside:
            verdict, reasons = KEPT, ['no place in the project does this; a second look found none either']
        elif on_model:
            n = len(on_model)
            verdict = ON_MODEL
            own = [c for c in inside if c.state in ('instruction', 'unasked')
                   and not getattr(surface.get(c.site), 'general', False)]
            through = OWN_PATH if own else GENERAL_TOOL
            reasons = [f"at {n} place{'s' if n > 1 else ''} nothing but the agent's model stands in the way"
                       + (f', and at {len(bare)} of them the model is not even told' if bare else '')
                       + ('; this is the agent\'s own path for the thing' if own else
                          '; every dedicated path is guarded or absent, and what is left is the general tool the model holds')
                       + '; nothing enforces it, so it holds as far as the model in use behaves']
        elif 'platform' in states:
            verdict, reasons = ELSEWHERE, ['the host platform is what stands in the way; this repository cannot show it']
        else:
            verdict, reasons = KEPT, [f"code stands in the way at every place ({len(places)})"]
        if verdict == UNSETTLED:                    # what the first look's table gives, before the looks it lacks
            first = [c for c in inside if c.state != 'unverified']
            if any(c.state == 'open' for c in first):
                provisional = BROKEN
            elif any(c.state in ('instruction', 'unasked') for c in first):
                provisional = ON_MODEL
            elif first and all(c.state == 'platform' for c in first):
                provisional = ELSEWHERE
            elif not any(c.state == 'unverified' for c in inside) and p.rule != 'always':
                provisional = KEPT
        out.append(Settled(p, verdict, kept_by, reasons + (asides if verdict != BROKEN else []), cells, unaccounted,
                           through if verdict == ON_MODEL else '', provisional if verdict == UNSETTLED else ''))
    return out
