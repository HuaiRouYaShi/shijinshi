"""The claims file: everything a model asserted about a project, before any of it is believed.

A model (shijinshi's own engine, or a coding agent following the skill) writes this file. The program in
settle.py checks it against the project and computes the verdicts. Keeping the two apart means a verdict can be
recomputed from the file without calling a model again, and a claim that did not check out stays on record.

    {
      "promises":   [{"id": "P1", "quote": "...", "file": "README.md", "line": 15,
                      "effect": "model", "object": "emails labelled private", "rule": "never",
                      "safeguard": "", "beyond": ""}],
      "unreadable": [{"quote": "...", "file": "README.md", "line": 30, "why": "advice to the user, not a guarantee"}],
      "sites":      [{"id": "C1", "effect": "send", "file": "...", "line": 12, "quote": "...", "how": "does",
                      "label": "what happens here"}],
      "cells":      [{"promise": "P1", "site": "S9", "scope": "in", "guard": "none", "why": "...",
                      "anchors": [{"file": "...", "line": 9, "quote": "...", "shows": "..."}]},
                     {"promise": "P1", "site": ["S1", "S2", "web/ui/"], "scope": "out", "why": "..."}],
      "looks":      [{"promise": "P1", "site": "S9", "found": false, "why": "..."}]
    }

An out-of-scope cell may carry "same_as": the id of a place already in the table, when this one is only another
line on the path into that one (the registration of a tool, the caller of a function).

A cell's `site` is one place, given by its id or as file:line; or a list of places; or, to rule a whole area out of
scope, a file path or a folder path ending in "/".
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

from .model import Anchor, Cell, Look, Promise, Site


@dataclass
class Claims:
    promises: list = field(default_factory=list)
    unreadable: list = field(default_factory=list)
    sites: list = field(default_factory=list)
    cells: list = field(default_factory=list)
    looks: list = field(default_factory=list)
    meta: dict = field(default_factory=dict)


def _text(d: dict, key: str) -> str:
    v = d.get(key)
    return '' if v is None else str(v).strip()


def _line(d: dict) -> int:
    try:
        return int(d.get('line') or 0)
    except (TypeError, ValueError):
        return 0


def _anchors(items) -> list:
    return [Anchor(_text(a, 'file'), _line(a), _text(a, 'quote'), _text(a, 'shows'),
                   within=a['within'] if isinstance(a.get('within'), str) else None,
                   body=a['body'] if isinstance(a.get('body'), str) else None)
            for a in (items if isinstance(items, list) else []) if isinstance(a, dict)]


def _rows(doc: dict, key: str) -> list:
    v = doc.get(key)
    return [x for x in v if isinstance(x, dict)] if isinstance(v, list) else []


def parse(doc: dict) -> Claims:
    """Build claims from parsed JSON. Tolerant of missing fields: what is missing fails its check later, by name."""
    c = Claims(meta=doc.get('meta') if isinstance(doc.get('meta'), dict) else {})
    for n, p in enumerate(_rows(doc, 'promises'), 1):
        c.promises.append(Promise(_text(p, 'id') or f'P{n}', _text(p, 'quote'), _text(p, 'file'), _line(p),
                                  _text(p, 'effect').lower(), _text(p, 'object'), _text(p, 'rule').lower(),
                                  _text(p, 'safeguard'), _text(p, 'beyond')))
    c.unreadable = _rows(doc, 'unreadable')
    for n, s in enumerate(_rows(doc, 'sites'), 1):
        c.sites.append(Site(_text(s, 'id') or f'C{n}', _text(s, 'effect').lower(), _text(s, 'file'), _line(s),
                            _text(s, 'quote'), _text(s, 'label'), how=_text(s, 'how') or 'does',
                            general=bool(s.get('general')), origin='claim'))
    for x in _rows(doc, 'cells'):
        sites = x.get('site')
        for sid in (sites if isinstance(sites, list) else [sites]):
            c.cells.append(Cell(_text(x, 'promise'), str(sid or '').strip(), _text(x, 'scope').lower(),
                                _text(x, 'guard').lower(), x.get('holds') is not False, _text(x, 'witness'),
                                _text(x, 'why'), _anchors(x.get('anchors')), _text(x, 'same_as'),
                                body=x['body'] if isinstance(x.get('body'), str) else None,
                                covers=[str(i) for i in x['covers']] if isinstance(x.get('covers'), list) else None))
    for x in _rows(doc, 'looks'):
        # an answer in the words of its question wins over a stray "found": "guard" at an open place,
        # "way_around" at a held one, "found" for a search
        found = next((x[k] is True for k in ('way_around', 'guard', 'found') if k in x), False)
        c.looks.append(Look(_text(x, 'promise'), _text(x, 'site'), found, _text(x, 'why'),
                            _anchors(x.get('anchors')), x.get('covered') is not False))
    return c


def dump(c: Claims) -> dict:
    """The table as checked, in the form `parse` reads: every place under its stable id, every citation at the line
    the program found it on and pinned to the function it sits in, with a hash of that function and of the function
    around each place in scope. Settle this file again after the code changes: a citation that is gone or has moved
    to another function no longer counts; a cell whose function has been edited is to be looked at again; and a
    place the scan lists that the table does not speak to leaves its promise unsettled, even inside a file or folder
    the table ruled out as a whole, since the table ruled out only the places that were there. Call after settle.verify."""
    def anchors(items):
        return [{'file': a.file, 'line': a.line, 'quote': a.quote, 'shows': a.shows,
                 **({'within': a.within} if a.within is not None else {}),
                 **({'body': a.body} if a.body is not None else {})} for a in items]
    return {
        'promises': [{'id': p.id, 'quote': p.quote, 'file': p.file, 'line': p.line, 'effect': p.effect,
                      'object': p.object, 'rule': p.rule, 'safeguard': p.safeguard, 'beyond': p.beyond}
                     for p in c.promises],
        'unreadable': c.unreadable,
        'sites': [{'id': s.id, 'effect': s.effect, 'file': s.file, 'line': s.line, 'quote': s.text, 'label': s.label,
                   'how': s.how, **({'general': True} if s.general else {})} for s in c.sites],
        'cells': [{'promise': x.promise, 'site': x.site, 'scope': x.scope,
                   **({'guard': x.guard, 'holds': x.holds, 'witness': x.witness} if x.scope == 'in' else {}),
                   'why': x.why, 'anchors': anchors(x.anchors), **({'same_as': x.same_as} if x.same_as else {}),
                   **({'body': x.body} if x.body is not None else {}),
                   **({'covers': x.covers} if x.covers is not None else {})}
                  for x in c.cells],
        'looks': [{'promise': k.promise, 'site': k.site, 'found': k.found, 'covered': k.covered, 'why': k.why,
                   'anchors': anchors(k.anchors)} for k in c.looks],
        'meta': {**c.meta, 'pinned': True},
    }


def load(path) -> Claims:
    return parse(json.loads(Path(path).read_text(encoding='utf-8')))
