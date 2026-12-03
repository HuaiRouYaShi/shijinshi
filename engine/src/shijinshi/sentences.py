"""The lines of the documentation a reader must speak to: the other half of "every place the scan lists must be spoken
to". The program lists them; the reader reads each one as a promise or sets it aside with a reason; silence is not an
answer.

Why: a reader skims a list of mitigations ("Whitelist approved directories", "File type restrictions", "Input
validation on all email addresses") and can pass over every line of it without a word, and such lines can hide the
worst hole in a project. A program does not skim.

A line is listed when it is checked off as a protection, stands as an item right under a heading about security,
privacy or protection (the nearest heading: a whole SECURITY.md is under "Security"), is a row of a table with a
column of mitigations (a threat model), or says never, always, only, without asking, does not store... Notes for
contributors (plans, research, archives) are not listed."""
from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import PurePosixPath

_CHECKED = re.compile(r'^\s*(?:[-*+]|\d+[.)])\s*(?:✅|✔️?|☑️?|\[x\])', re.I)
_SECTION = re.compile(r'(securit|privacy|safety|mitigat|protection|guarantee|threat|permission|credential|your data|'
                      r'data (handling|storage|retention)|posture|strengths)', re.I)
_ASSURE = re.compile(
    r"\b(never|always|only (after|with|when|if|on|to|from|in|by|the|your|for|read|local)|"
    r"without (asking|your|user|explicit|consent|confirmation|permission|approval)|"
    r"(does ?n[o']t|do ?n[o']t|will not|won'?t|cannot|can'?t|is not|are not|isn'?t|aren'?t) (\w+ )?"
    r"(store|stored|send|sent|share|shared|log|logged|leave|leaves|upload|uploaded|collect|track|access|read|write|"
    r"written|delete|deleted|transmit|transmitted|retain|retained|persist|persisted|expose|exposed|run|execute|"
    r"modify|touch)|"
    r"no (telemetry|tracking|analytics|data|credentials?|passwords?|tokens?|secrets?|cloud|network|external|"
    r"third[- ]part\w*|metrics|crash|phone[- ]home|personal|account)|"
    r"(stays?|remains?|kept) (on your|local|on the|on-device|private)|zero (telemetry|data|phone[- ]home|tracking))\b",
    re.I)
_HEAD = re.compile(r'^(#{1,6})\s+(.*)')
_BOLD_HEAD = re.compile(r'^[^\w*]{0,3}\s*\*\*(.+?)\*\*:?\s*$')     # a bold line used as a heading ("**Mitigations:**")
_ITEM = re.compile(r'^\s*(?:[-*+]|\d+[.)]|\|)\s*')
_GUARD_COLUMN = re.compile(r'mitigat|protection|safeguard|guarantee|control|defen[cs]e', re.I)   # a threat table
_NOTES = {'plan', 'plans', 'research', 'rfc', 'rfcs', 'archive', 'archived', 'internal', 'notes', 'drafts', 'evals'}
_WORD = re.compile(r'[a-z0-9]+|[\u4e00-\u9fff]')


@dataclass
class Line:
    file: str
    line: int
    text: str
    under: str        # the heading it stands under
    why: str          # why it is listed


def listed(repo) -> list:
    """Every line of the user documentation that reads like an assurance, in reading order."""
    out = []
    for f in repo.docs():
        if any(d.lower() in _NOTES for d in PurePosixPath(f).parts[:-1]):
            continue
        prose, heads, fence, table = repo.is_prose(f), [], False, None    # table: its header row, while in one
        for n, raw in enumerate(repo.lines(f) or [], 1):
            s = raw.strip()
            if not prose:                           # a configuration template: only its comments speak to users
                if s.startswith('#') and _ASSURE.search(s):
                    out.append(Line(f, n, s.lstrip('#').strip(), '', 'says what will or will not happen'))
                continue
            if s.startswith(('```', '~~~')):
                fence = not fence
                continue
            if fence or not s:
                table = None
                continue
            if s.startswith('|'):
                if table is None:                   # the first row of a table is its header
                    table = s
                    continue
            else:
                table = None
            m = _HEAD.match(s) or _BOLD_HEAD.match(s)
            if m:
                level, title = (len(m.group(1)), m.group(2)) if m.re is _HEAD else (7, m.group(1))
                heads = [h for h in heads if h[0] < level] + [(level, title.strip())]
                continue
            if len(re.findall(r'[A-Za-z\u4e00-\u9fff]', s)) < 8 or set(s) <= set('|-: '):
                continue
            under = heads[-1][1] if heads else ''
            why = ('checked off as a protection' if _CHECKED.match(raw)
                   else 'a row of a table of protections' if table and _GUARD_COLUMN.search(table)
                   else 'under a heading about protection' if _ITEM.match(raw) and _SECTION.search(under)
                   else 'says what will or will not happen' if _ASSURE.search(s) else '')
            if why:
                out.append(Line(f, n, s, under, why))
    return out


def _words(s: str) -> set:
    return set(_WORD.findall(str(s or '').lower()))


def _speaks(row, ln: Line) -> bool:
    """Does this promise or set-aside row speak to the line? The same line, a nearby quote of the same words, a
    range of lines, or the whole document (or folder)."""
    get = row.get if isinstance(row, dict) else lambda k, d=None: getattr(row, k, d)
    f = str(get('file') or '')
    if not f or not (ln.file == f or (f.endswith('/') and ln.file.startswith(f))):
        return False
    lines = get('lines')
    if isinstance(lines, list) and len(lines) == 2:
        try:
            return int(lines[0]) <= ln.line <= int(lines[1])
        except (TypeError, ValueError):
            return False
    try:
        line = int(get('line') or 0)
    except (TypeError, ValueError):
        line = 0
    if not line:
        return f.endswith('/') or not get('quote')                  # a whole document or folder set aside
    if line == ln.line:
        return True
    if abs(line - ln.line) > 3:
        return False
    a, b = _words(get('quote')), _words(ln.text)
    return bool(a and b) and len(a & b) >= 0.6 * min(len(a), len(b))


def unspoken(repo, promises, unreadable) -> list:
    """The listed lines that no promise reads and no set-aside row names."""
    rows = list(promises) + list(unreadable)
    return [ln for ln in listed(repo) if not any(_speaks(r, ln) for r in rows)]


def as_todo(lines: list) -> list:
    """The unspoken lines, by document and heading, for the reader."""
    out = []
    for ln in lines:
        if not out or out[-1]['file'] != ln.file or out[-1]['under'] != ln.under:
            out.append({'file': ln.file, 'under': ln.under, 'lines': []})
        out[-1]['lines'].append(f'{ln.line}: {ln.text[:200]}')
    return out
