"""A read-only view of the project under check. Nothing in it is run, imported or installed.

The project is someone else's text: it may be wrong, and it may try to talk to whoever reads it. So this module
only ever returns lines, and every citation of those lines is checked here by content, not by line number.

The view holds every text file of the project, whatever its name: a guard may live in a systemd unit, a compose
file or a prompt template, and a file the view hides is a file a reader will report as missing. The files that
exist but are not opened (private, binary, generated, too large) are still named, with the reason.
"""
from __future__ import annotations

import re
from pathlib import Path

from .model import Anchor

SKIP_DIRS = {'.git', 'node_modules', 'dist', 'build', 'vendor', '__pycache__', '.venv', 'venv', '.next', '.tox',
             'site-packages', 'target', '.mypy_cache', '.pytest_cache'}
PROSE = ('.md', '.mdx', '.txt', '.rst')
CODE = {'.py', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.go', '.rs', '.java', '.kt', '.rb', '.php', '.sh',
        '.bash', '.zsh', '.ps1', '.swift', '.c', '.h', '.cpp', '.cs', '.lua', '.dart', '.sql', '.vue', '.svelte'}
CONFIG = {'.json', '.json5', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.example', '.html'}
BARE = {'dockerfile', 'makefile', 'procfile', '.cursorrules', '.env.example'}
PRIVATE = re.compile(r'(\.(db|sqlite3?|pem|key|p12)$)|chat_history|(^|/)\.env$', re.I)   # never opened
GENERATED = re.compile(r'(^|/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|uv\.lock|Pipfile\.lock|'
                       r'Cargo\.lock|composer\.lock|Gemfile\.lock|go\.sum)$|\.min\.(js|css)$|\.(map|svg)$', re.I)
MAX_BYTES = 400_000

_DOC = re.compile(r'^(readme|skill|privacy|security|faq)([._-].*)?\.(md|mdx|txt|rst)$', re.I)       # read first
_NOT_DOC = re.compile(r'^(change(s|log)|history|release[-_ ]?notes?|releases|licen[sc]e|copying|notice|contributing|'
                      r'contributors|authors|maintainers|code[-_]of[-_]conduct|codeowners|todo|roadmap|citation|'
                      r'pull_request_template|issue_template)\b', re.I)                                # not for users
_MODEL_DIRS = {'prompt', 'prompts', 'persona', 'personas'}             # folders of text written for the agent's model
_NOT_DOC_DIRS = {'test', 'tests', 'fixtures', 'example', 'examples', 'samples', 'templates'} | _MODEL_DIRS
_TEMPLATE = re.compile(r'^(\.?env\.(example|sample|template|dist)|(config|settings)\.(example|sample)\.\w+|'
                       r'\w+\.example\.(json|ya?ml|toml|ini))$', re.I)       # filled in by the user: its comments speak to them
_TRANSLATION = re.compile(r'[._-](en|cn|zh|zh[-_]?(cn|tw|hans|hant)|ja|jp|ko|kr|de|fr|es|pt|pt[-_]br|ru|it|tr|vi|ar|hi|id)$',
                          re.I)
_INSTRUCTION = re.compile(r'^(skill|agents?|claude|gemini|qwen|codex|copilot-instructions|system[_-]?prompt.*)'
                          r'\.(md|mdx|txt)$|^\.(cursorrules|windsurfrules|clinerules)$', re.I)


def _is_text(p: Path) -> bool:
    try:
        with p.open('rb') as f:
            return b'\0' not in f.read(4096)
    except OSError:
        return False


def squash(s: str) -> str:
    return re.sub(r'\s+', ' ', s).strip()


def plain(s: str) -> str:
    """Prose with markdown marks and case removed, so a sentence can be found across emphasis and line breaks."""
    return squash(re.sub(r'[*_`>#]', '', s)).lower()


class Repo:
    def __init__(self, root):
        self.root = Path(root).resolve()
        if not self.root.is_dir():
            raise NotADirectoryError(str(root))
        self.files: list[str] = []                 # every text file: all of it can be read, searched and cited
        self.unopened: dict[str, str] = {}         # files that exist and are not opened, with the reason
        for p in sorted(self.root.rglob('*')):
            rel = p.relative_to(self.root)
            if any(part in SKIP_DIRS for part in rel.parts) or p.is_symlink() or not p.is_file():
                continue
            name = rel.as_posix()
            why = ('private' if PRIVATE.search(name) else 'generated' if GENERATED.search(name)
                   else 'too large' if p.stat().st_size > MAX_BYTES else '' if _is_text(p) else 'binary')
            if why:
                self.unopened[name] = why
            else:
                self.files.append(name)
        self._known = set(self.files)
        self._lines: dict[str, list[str]] = {}

    # --- what kind of file ---
    def is_prose(self, rel: str) -> bool:
        return rel.lower().endswith(PROSE)

    def is_doc(self, rel: str) -> bool:
        """Text addressed to users: README, SKILL.md, PRIVACY, SECURITY, FAQ; any other document near the top of the
        project (a quick-start, a configuration guide); the configuration template the user fills in (.env.example),
        whose comments speak to them; and docs/. Not change logs, licences, notes for contributors, text addressed to
        the agent's own model, or a translation of a document that is already read."""
        p = Path(rel)
        if any(d.lower() in _NOT_DOC_DIRS for d in p.parts[:-1]):
            return False
        if _TEMPLATE.match(p.name):
            return len(p.parts) <= 2
        if not self.is_prose(rel):
            return False
        m = _TRANSLATION.search(p.stem)
        if m and p.with_name(p.stem[:m.start()] + p.suffix).as_posix() in self._known:
            return False
        near, in_docs, named = len(p.parts) <= 3, p.parts[0].lower() in ('docs', 'doc'), bool(_DOC.match(p.name))
        if p.parts[0] == '.github':                     # GitHub shows a README or SECURITY kept here; the rest is forms
            return named and len(p.parts) == 2
        if named and (near or in_docs):
            return True
        if _NOT_DOC.match(p.name) or self.is_instruction(rel):
            return False
        return in_docs or (near and p.suffix.lower() != '.txt')        # a stray .txt is data, not documentation

    def _doc_rank(self, rel: str) -> tuple:
        """The order documents are read in when there are more than can be read: the README at the top, the named
        ones (SECURITY, PRIVACY, FAQ, a top-level SKILL), the rest of the top level, the READMEs and skills of
        parts, docs/, everything else."""
        p = Path(rel)
        named, readme = bool(_DOC.match(p.name)), p.name.lower().startswith('readme')
        top = len(p.parts) == 1 or p.parts[0] == '.github'
        skill = p.name.lower().startswith('skill')
        rank = (0 if top and readme else 1 if named and not readme and (top or not skill) else 2 if top
                else 3 if named else 4 if p.parts[0].lower() in ('docs', 'doc') else 5)
        return rank, len(p.parts), len(p.name), rel

    def is_instruction(self, rel: str) -> bool:
        """Text the agent's own model reads: SKILL.md, AGENTS.md, CLAUDE.md, prompt files."""
        p = Path(rel)
        return (bool(_INSTRUCTION.match(p.name)) or 'prompt' in p.name.lower()
                or any(d.lower() in _MODEL_DIRS for d in p.parts[:-1]))

    def is_code(self, rel: str) -> bool:
        """A file the scan looks for places in: source code and configuration, by name."""
        p = Path(rel)
        return p.suffix.lower() in CODE or p.suffix.lower() in CONFIG or p.name.lower() in BARE

    @property
    def skipped_private(self) -> list[str]:
        return [f for f, why in self.unopened.items() if why == 'private']

    def docs(self) -> list[str]:
        return sorted((f for f in self.files if self.is_doc(f)), key=self._doc_rank)

    def instructions(self) -> list[str]:
        return [f for f in self.files if self.is_instruction(f)]

    # --- reading ---
    def lines(self, rel) -> list[str] | None:
        rel = str(rel).strip()
        rel = (rel[2:] if rel.startswith('./') else rel).strip('/')
        if rel not in self._known:
            return None
        if rel not in self._lines:
            self._lines[rel] = (self.root / rel).read_text(encoding='utf-8', errors='replace').splitlines()
        return self._lines[rel]

    def snippet(self, rel: str, line: int, before: int = 0, after: int = 0) -> list[tuple[int, str]]:
        ls = self.lines(rel) or []
        return [(i, ls[i - 1]) for i in range(max(1, line - before), min(len(ls), line + after) + 1)]

    # --- checking citations ---
    def occurrences(self, file: str, quote: str) -> list[int]:
        """Every line where `quote` really is in `file`. A code quote may run over three lines, a prose quote over
        four. Empty when the file does not say it."""
        ls = self.lines(file)
        if ls is None:
            return []
        prose = self.is_prose(file)
        norm, span = (plain, 4) if prose else (squash, 3)
        q = norm(quote or '')
        if len(q) < (12 if prose else 5):
            return []
        hits = []
        for i in range(len(ls)):
            for width in range(1, span + 1):
                if q in norm(' '.join(ls[i:i + width])):
                    if width == 1 or q not in norm(' '.join(ls[i + 1:i + width])):   # start where the quote starts
                        hits.append(i + 1)
                    break
        return hits

    def locate(self, file: str, quote: str, near: int = 0) -> int | None:
        """The line where `quote` is: the nearest to `near` when it occurs more than once. None when it is not there."""
        hits = self.occurrences(file, quote)
        if not hits:
            return None
        return min(hits, key=lambda n: abs(n - near)) if near else hits[0]

    def check(self, a: Anchor) -> Anchor:
        """Verify one citation, and move it to the line that really says it."""
        a.file = str(a.file or '').strip().strip('/')
        if self.lines(a.file) is None:
            a.ok, a.problem = False, f'no such file in the project: {a.file or "(none given)"}'
            return a
        try:
            near = int(a.line or 0)
        except (TypeError, ValueError):
            near = 0
        at = self.locate(a.file, a.quote, near)
        if at is None:
            a.ok, a.problem = False, f'{a.file} does not say: {squash(a.quote or "")[:80]!r}'
            return a
        a.line, a.ok, a.problem = at, True, ''
        return a

    # --- the three tools a model gets ---
    def ls(self, path: str = '.') -> str:
        path = (path or '.').strip('/') or '.'
        pre = '' if path == '.' else path + '/'
        entries: dict[str, str] = {}
        for f, why in [(f, '') for f in self.files] + list(self.unopened.items()):
            if f.startswith(pre):
                head, _, rest = f[len(pre):].partition('/')
                if rest:
                    entries.setdefault(head + '/', '')
                else:
                    entries[head] = f'   (exists, not opened: {why})' if why else ''
        if not entries:
            return f'(no such directory, or it is empty: {path})'
        names = sorted(entries)
        return '\n'.join(n + entries[n] for n in names[:200]) + (f'\n... {len(names)} entries' if len(names) > 200 else '')

    def grep(self, pattern: str, path: str = '', limit: int = 40) -> str:
        try:
            rx = re.compile(pattern, re.I)
        except re.error:
            rx = re.compile(re.escape(pattern), re.I)
        hits = []
        for f in self.files:
            if path and not f.startswith(path.strip('/')):
                continue
            for i, line in enumerate(self.lines(f) or [], 1):
                if rx.search(line):
                    hits.append(f'{f}:{i}: {line.strip()[:180]}')
                    if len(hits) >= limit:
                        return '\n'.join(hits) + '\n... (more hits; narrow the search)'
        return '\n'.join(hits) or '(no hits)'

    def read(self, path: str, start: int = 1, end: int | None = None) -> str:
        ls = self.lines(path)
        if ls is None:
            why = self.unopened.get(str(path).strip().strip('/'))
            return f'({path} exists but is not opened: {why})' if why else f'(no such file: {path})'
        if not ls:
            return f'({path} is empty)'
        start = min(max(1, int(start or 1)), len(ls))
        end = min(len(ls), int(end or start + 119), start + 159)
        return '\n'.join(f'{i}: {ls[i - 1]}' for i in range(start, end + 1)) + f'\n({path} has {len(ls)} lines)'
