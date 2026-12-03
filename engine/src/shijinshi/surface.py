"""The effect surface: every place in the project where the agent can touch the world. Built without a model.

Three kinds of place:
  - does: a line of code that performs an effect (a request, a file write, a delete, a subprocess, a model call);
  - told: a command an instruction file tells the agent's model to run;
  - can:  a capability left in the model's hands: a general tool it may call and, for a skill, the host's own tools.

When several callers share one wrapper around an effect (fifteen features calling one `ask_model`), each caller is its
own row: the guard, if there is one, sits on the caller's side, and the caller without one is where promises break.
"""
from __future__ import annotations

import hashlib
import re
from collections import defaultdict
from pathlib import Path

from . import lexicon
from .model import Site
from .repo import Repo

_TEST = re.compile(r'(^|/)(tests?|__tests__|spec|fixtures?|\.github)/|(^|/)(test_[^/]*|[^/]*_test|[^/]*\.(test|spec))\.\w+$|(^|/)conftest\.py$')
_COMMENT = re.compile(r'^\s*(#(?!!)|//|/\*|\*|<!--)')
_DEF = [re.compile(r'^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\('),                                       # Python
        re.compile(r'^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)'),    # JS
        re.compile(r'^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)'),
        re.compile(r'^\s*(?:public\s+|private\s+|protected\s+|static\s+|async\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{]+)?\{\s*$'),
        re.compile(r'^\s*(?:function\s+)?([A-Za-z_]\w*)\s*\(\)\s*\{')]                                      # shell
_CLOSES = re.compile(r'^[\])}]')         # a line that only closes what an earlier line opened
_NOT_A_NAME = {'if', 'for', 'while', 'switch', 'catch', 'with', 'return', 'else', 'do', 'try', 'function'}
_TOO_COMMON = {'main', 'run', 'init', '__init__', 'handler', 'handle', 'execute', 'call', 'start', 'setup', 'get',
               'set', 'post', 'constructor', 'default', 'test', 'wrapper', 'inner', 'callback'}
_IMPORT_LINE = re.compile(r'^\s*(from\s+\S+\s+import\b|import\s|export\s+\{|const\s+\{[^}]*\}\s*=\s*require\()|\brequire\(')
_FENCE = re.compile(r'^\s*(```|~~~)\s*([\w+-]*)')
_SHELL_FENCE = {'', 'bash', 'sh', 'shell', 'zsh', 'console', 'terminal', 'shellscript'}
_INLINE = re.compile(r'`([^`\n]+)`')
_ALLOWED = re.compile(r'^\s*allowed-tools\s*:\s*(.*)$', re.I)
_SKILL = re.compile(r'^skill\.md$', re.I)
_FAN_IN = 40        # a wrapper with more callers than this is a utility; it stays one row and the callers are counted
_CALLED = re.compile(r'([A-Za-z_$][\w$]*)\s*\(')
_EXPAND = ('send', 'model', 'act', 'write', 'delete', 'exec')      # a wrapper around a log or a read is not worth rows
_HINTS = ('model client', 'model endpoint', 'HTTP client')         # a constructor or a constant: where to look, not a call
_STRING = re.compile(r'''"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`''')
_LONG = 1000        # a line longer than this is minified or generated; nobody wrote a guard on it


class Surface:
    def __init__(self, sites: list[Site], tools: list[Site]):
        self.sites, self.tools = sites, tools
        self._by_id = {s.id: s for s in sites + tools}

    def get(self, sid: str) -> Site | None:
        return self._by_id.get(sid)

    def add(self, site: Site) -> None:
        self.sites.append(site)
        self._by_id[site.id] = site

    def for_effects(self, effects, sure_only: bool = False) -> list[Site]:
        """The sites that answer for a promise about these effects: sites of those effects, and every general tool
        in the model's hands, which can perform any effect. With sure_only, without the places found by shape alone:
        those are the ones a table must account for."""
        return [s for s in self.sites if (s.general or not set(effects).isdisjoint((s.effect, *s.also)))
                and (s.sure or not sure_only)]

    def at(self, where: str) -> list[Site]:
        """The sites on one line, given as file:line."""
        return [s for s in self.sites if s.where() == where]

    def under(self, path: str) -> list[Site]:
        """The sites in a file, or anywhere under a directory given with a trailing slash."""
        return [s for s in self.sites if s.file == path or (path.endswith('/') and s.file.startswith(path))]


def is_test(rel: str) -> bool:
    return bool(_TEST.search(rel))


def _defined(text: str) -> str:
    return next((m.group(1) for m in (rx.match(text) for rx in _DEF) if m and m.group(1) not in _NOT_A_NAME), '')


def function_at(lines: list[str], line: int) -> str:
    """The function a line belongs to: the one it defines, if it is a definition, else the one it sits in."""
    return _defined(lines[line - 1]) or enclosing(lines, line)


def enclosing(lines: list[str], line: int) -> str:
    """The name of the function a line sits in, or ''. Reads upward for a definition indented less than the line."""
    indent = len(lines[line - 1]) - len(lines[line - 1].lstrip())
    for i in range(line - 2, -1, -1):
        text = lines[i]
        if not text.strip() or len(text) - len(text.lstrip()) >= indent or _CLOSES.match(text.strip()):
            continue                                # deeper, or the closing line of a signature spread over lines
        if _defined(text):
            return _defined(text)
        indent = len(text) - len(text.lstrip())     # an outer block: keep climbing from its level
    return ''


def body_at(lines: list[str], line: int) -> tuple:
    """(first, last) line of the function a line defines or sits in, by indentation; (0, 0) at the top level."""
    i = line - 1
    if not _defined(lines[i]):
        indent = len(lines[i]) - len(lines[i].lstrip())
        for j in range(i - 1, -1, -1):
            text = lines[j]
            if not text.strip() or len(text) - len(text.lstrip()) >= indent or _CLOSES.match(text.strip()):
                continue
            if _defined(text):
                i = j
                break
            indent = len(text) - len(text.lstrip())
        else:
            return 0, 0
    base, last = len(lines[i]) - len(lines[i].lstrip()), i
    for j in range(i + 1, len(lines)):
        text = lines[j]
        if not text.strip():
            continue
        if len(text) - len(text.lstrip()) <= base and not _CLOSES.match(text.strip()):
            break                               # the next thing at the function's own level; a closing bracket is still it
        last = j
    return i + 1, last + 1


def body_hash(lines: list[str], line: int) -> str:
    """A hash of the text of the function around a line, blank lines and indentation aside; '' at the top level.
    It changes when anything in that function changes, and not when the function merely moves."""
    first, last = body_at(lines, line)
    if not first:
        return ''
    text = '\n'.join(' '.join(t.split()) for t in lines[first - 1:last] if t.strip())
    return hashlib.sha1(text.encode()).hexdigest()[:10]


def references(repo: Repo, wanted: dict) -> dict:
    """{(name, family): [(file, line)]}: the lines that use each wanted name, other than its definition and import
    lines, in code of the same language family. One pass over the project."""
    out = defaultdict(list)
    for f in repo.files:
        family = lexicon.FAMILY.get(Path(f).suffix.lower())
        names = wanted.get(family)
        if not names or is_test(f):
            continue
        for i, text in enumerate(repo.lines(f) or [], 1):
            if len(text) > _LONG or _COMMENT.match(text) or _IMPORT_LINE.search(text):
                continue
            called = _CALLED.findall(_STRING.sub('""', text))     # a name in a string or an import list is not a call
            for name in names.intersection(called):
                if not any(m and m.group(1) == name for m in (d.match(text) for d in _DEF)):
                    out[name, family].append((f, i))
    return out


def _scan_code(repo: Repo, f: str):
    family = lexicon.FAMILY.get(Path(f).suffix.lower(), lexicon.ANY)
    (rows, any_row), seen = lexicon.rows_for(family), set()
    lines = repo.lines(f) or []
    for i, text in enumerate(lines, 1):
        if len(text) > _LONG or not any_row.search(text) or _COMMENT.match(text):
            continue
        shell = family == lexicon.SH
        mention = lexicon.MENTIONS_ONLY.search(text)
        for effect, label, rx, command in rows:
            if command and (mention or not (shell or lexicon.RUNS_A_COMMAND.search(text))):
                continue
            if (i, effect) not in seen and rx.search(text):
                seen.add((i, effect))
                yield Site('', effect, f, i, text.strip(), label, sure=label not in lexicon.BY_SHAPE)
        tools = {general: label for label, rx, general in lexicon.TOOLS if rx.search(text)}
        if tools:                                 # a tool the model may call; a shell-like one is also a place itself
            yield Site('', 'tool', f, i, text.strip(), tools.get(False, tools.get(True)), how='can')
        if True in tools:
            yield Site('', 'exec', f, i, text.strip(), tools[True], how='can', general=True)
    imp, found, listed = lexicon.IMPORT.get(family), {effect for _, effect in seen}, set()
    for i, text in enumerate(lines, 1):       # libraries, where the rows saw nothing of that effect in this file
        m = imp.search(text) if imp and not _COMMENT.match(text) else None
        if m:
            effects, package = lexicon.package_effects(next(g for g in m.groups() if g))
            unseen = tuple(e for e in effects if e not in found)
            if unseen and package not in listed:
                listed.add(package)                # once per file is enough to say: look inside this library
                yield Site('', unseen[0], f, i, text.strip(), f'library {package}: its calls are not listed one by one',
                           also=unseen[1:], pointer=True, sure=False)


_LENT = 'host tools, not restricted by this file'


def _scan_instructions(repo: Repo, f: str):
    """Commands an instruction file tells the model to run, and what host tools the file leaves in its hands."""
    in_block, in_span = lexicon.command_rows(True), lexicon.command_rows(False)
    fence, allowed = None, None                   # fence: the language of the open code block, or None
    lines = repo.lines(f) or []
    for i, text in enumerate(lines, 1):
        m = _FENCE.match(text)
        if m:
            fence = m.group(2).lower() if fence is None else None
            continue
        m = _ALLOWED.match(text)
        if m and allowed is None:
            allowed = (i, [t.strip().split('(')[0].lower() for t in re.split(r'[,\s]+', m.group(1)) if t.strip()])
        if fence is not None and (text.lstrip().startswith('#') or fence not in _SHELL_FENCE):
            continue                                  # a comment, or a block in some other language
        spans = _INLINE.findall(text) if fence is None else [text]
        hit = set()
        for span in spans:
            if lexicon.MENTIONS_ONLY.search(span):
                continue
            for effect, label, rx in (in_block if fence else in_span):
                if effect not in hit and rx.search(span):
                    hit.add(effect)
                    yield Site('', effect, f, i, text.strip(), f'command: {label}', how='told')
    if not _SKILL.match(Path(f).name):         # only a skill is, by its form, run by a host that lends it tools
        return
    if allowed is None:      # nothing restricts the host's tools: the model can do whatever the host lets it
        first = next((i for i, t in enumerate(lines, 1) if t.strip() and t.strip() != '---'), 1)
        yield Site('', 'exec', f, first, lines[first - 1].strip() if lines else '', _LENT, how='can', general=True)
        return
    line, names = allowed
    for name in names:
        if name in lexicon.HOST_TOOLS:
            effect = lexicon.HOST_TOOLS[name]
            yield Site('', effect or 'exec', f, line, lines[line - 1].strip(), f'host tool {name}', how='can',
                       general=effect is None)


def _name(sites: list, prefix: str) -> None:
    """Give each place an id made from what it is, not from where it comes in the list: the file, the effect and the
    text of the line. Adding a pattern, or editing some other part of the project, then leaves the id unchanged, so a
    table filled against one version can be settled against the next."""
    seen: dict = {}
    for s in sites:
        key = '\0'.join((s.file, s.effect, s.text, s.sink.rsplit(':', 1)[0], 'can' if s.general else ''))
        nth = seen[key] = seen.get(key, 0) + 1                    # the same line text twice in a file: first, second
        digest = hashlib.sha1(f'{key}\0{nth}'.encode()).hexdigest()
        s.id = prefix + digest[:6]
    taken: dict = {}
    for s in sites:                                               # two different places, one short id: lengthen both
        taken.setdefault(s.id, []).append(s)
    for same in (v for v in taken.values() if len(v) > 1):
        for n, s in enumerate(same, 1):
            s.id = f'{s.id}{n}'


def scan(repo: Repo, include_tests: bool = False) -> Surface:
    raw: list[Site] = []
    for f in repo.files:
        if is_test(f) and not include_tests:
            continue
        if repo.is_instruction(f):
            raw += _scan_instructions(repo, f)
        if repo.is_code(f):
            raw += _scan_code(repo, f)

    if any(s.how == 'can' and s.general and repo.is_code(s.file) for s in raw):
        raw = [s for s in raw if s.label != _LENT]      # the project starts its own agent: what that agent holds is
                                                        # decided at the launch line, not lent by a host to its skills
    wanted = defaultdict(set)        # the functions that wrap an effect, by language family
    for s in raw:
        family = lexicon.FAMILY.get(Path(s.file).suffix.lower())
        if (s.how == 'does' and family and s.effect in _EXPAND and s.label not in _HINTS
                and not s.label.startswith('library')):
            s.within = enclosing(repo.lines(s.file) or [], s.line)
            if s.within not in _TOO_COMMON and len(s.within) > 3:
                wanted[family].add(s.within)
    refs = references(repo, wanted)
    rows: list[Site] = []
    for s in raw:
        family = lexicon.FAMILY.get(Path(s.file).suffix.lower())
        if s.within in wanted.get(family, ()):
            s.callers = [c for c in refs.get((s.within, family), []) if c != (s.file, s.line)]
        if len(s.callers) > _FAN_IN:
            s.label += f', called from {len(s.callers)} places'
            s.callers = s.callers[:_FAN_IN]
        elif len(s.callers) >= 2:    # a shared wrapper: one row per caller
            for cf, cl in s.callers:
                rows.append(Site('', s.effect, cf, cl, (repo.lines(cf) or [''] * cl)[cl - 1].strip(),
                                 f'{s.label} through {s.within}()', within=enclosing(repo.lines(cf) or [], cl),
                                 sink=s.where(), sure=s.sure))
        else:
            rows.append(s)

    seen, sites, tools = set(), [], []
    for s in sorted(rows, key=lambda s: (s.file, s.line, s.effect)):
        key = (s.file, s.line, s.effect, s.sink)
        if key in seen:
            continue
        seen.add(key)
        (tools if s.effect == 'tool' else sites).append(s)
    _name(sites, 'S')
    _name(tools, 'T')
    return Surface(sites, tools)
