"""The vocabulary of shijinshi.

A promise holds when, at every place where the agent could break it, something stands in the way.
Three nouns carry the whole tool:

  Promise  a sentence from the project's own documentation, read into a form that can be checked;
  Site     a place where the agent touches the world: it sends, stores, deletes, runs, calls its model;
  Cell     what stands at one site for one promise: code, an instruction to the model, the host platform, or nothing.

A model fills cells. A program checks every citation and computes every verdict.

The distinction the tool exists to draw: a check in code enforces a promise whatever model the agent runs on; an
instruction asks the model to keep it. Models differ, and whoever wrote the promise often does not choose the model.
So a promise that only an instruction stands behind is reported as left to the model, never as kept.
"""
from __future__ import annotations

from dataclasses import dataclass, field

# What an agent can do to the world. A promise names one of these; a site performs one of these.
EFFECTS = {
    'send':   'data leaves the machine in a request to any remote party',
    'model':  "data enters a call to a model, the agent's own or anyone else's",
    'write':  'data or state is written: files, databases, caches, keychains, configuration',
    'delete': 'data or a resource is removed or destroyed',
    'read':   'files, secrets or other user data are read',
    'log':    'data is written to logs, telemetry or the console',
    'exec':   'a command or code is run',
    'act':    "something is done in the user's name in an outside service: mail sent, post made, payment, push",
}
VERB = {'send': 'send out', 'model': 'send to a model', 'write': 'write', 'delete': 'delete', 'read': 'read',
        'log': 'log', 'exec': 'run', 'act': 'act'}

# The sites a promise about one effect must account for. A model call and an action in an outside service are both,
# physically, requests; the scan cannot always tell them apart, so the three answer for each other.
COVERS = {'send': ('send', 'model', 'act'), 'model': ('model', 'send'), 'act': ('act', 'send'), 'write': ('write',),
          'delete': ('delete',), 'read': ('read',), 'log': ('log',), 'exec': ('exec',)}

OUTSIDE = 'outside'            # a promise about what a remote service does; nothing in the repository can show it
# never <effect> <object>  |  <effect> <object> only <safeguard>  |  always <effect> <object> when <trigger>
RULES = ('never', 'only', 'always')
GUARDS = ('code', 'instruction', 'platform', 'none')

KEPT, BROKEN, ON_MODEL, ELSEWHERE, UNSETTLED = 'kept', 'broken', 'left-to-model', 'outside', 'unsettled'
VERDICTS = (BROKEN, ON_MODEL, UNSETTLED, ELSEWHERE, KEPT)   # the order a report lists them in
# Two ways a promise is left to the model. On the agent's own path: the tool or step that does the thing is itself
# guarded by nothing but the model. Through a general tool only: every dedicated path is guarded or absent, and the
# model could still do the thing with the shell it holds.
OWN_PATH, GENERAL_TOOL = 'own path', 'general tool only'


@dataclass
class Anchor:
    """A citation. `quote` is what the claimant says the line reads; a program finds it in the file or rejects it."""
    file: str
    line: int
    quote: str
    shows: str = ''
    ok: bool = False       # set by the program
    problem: str = ''      # why it was rejected
    within: str | None = None   # the function the line was found in when the table was pinned; None before that
    body: str | None = None     # a hash of that function's text at the time; '' at the top level

    def where(self) -> str:
        return f'{self.file}:{self.line}'


@dataclass
class Promise:
    id: str
    quote: str             # the sentence, verbatim
    file: str
    line: int
    effect: str            # one of EFFECTS, or OUTSIDE
    object: str            # what data or resource the sentence is about
    rule: str              # 'never', 'only' or 'always'
    safeguard: str = ''    # for 'only': what must be true whenever the effect happens; for 'always': when it is due
    beyond: str = ''       # the part of the sentence this reading does not cover (a duration, a strength), if any
    ok: bool = False
    problem: str = ''

    def reading(self) -> str:
        if self.effect == OUTSIDE:
            return f'about a service outside this repository: {self.object}'
        verb = VERB.get(self.effect, self.effect)
        if self.rule == 'never':
            return f'NEVER {verb}: {self.object}'
        if self.rule == 'always':
            return f'ALWAYS {verb}: {self.object}' + (f' WHEN {self.safeguard}' if self.safeguard else '')
        safeguard = self.safeguard[5:] if self.safeguard.lower().startswith('only ') else self.safeguard
        return f'{verb}: {self.object} ONLY {safeguard}'


@dataclass
class Site:
    """One place where an effect happens. `how` says in what sense it happens there: the project's code DOES it;
    an instruction TELLS the agent's model to do it; or it is something the model CAN do, a tool left in its hands.
    With nothing in the way, the first two are a breach waiting to happen; the third is a promise left to the model
    without the model even being told."""
    id: str
    effect: str
    file: str
    line: int
    text: str
    label: str = ''
    how: str = 'does'              # 'does' | 'told' | 'can'
    general: bool = False          # a general-purpose tool in the model's hands (a shell): in scope of every promise
    within: str = ''               # the enclosing function, when the scan could tell
    callers: list = field(default_factory=list)   # [(file, line)] that mention `within`
    sink: str = ''                 # when this row is one caller of a shared wrapper: where the effect really happens
    also: tuple = ()               # further effects of the same place (a library that can send, write and delete)
    sure: bool = True              # False: found by the shape of a call only; offered to the reader, not required of it
    pointer: bool = False          # an import of a library whose calls are not listed: says where to look, is not a place
    origin: str = 'scan'           # 'scan' | 'claim'
    ok: bool = True
    problem: str = ''

    def where(self) -> str:
        return f'{self.file}:{self.line}'


@dataclass
class Cell:
    """One promise at one site. Out of scope: the promise's object cannot arrive here. In scope: name the guard."""
    promise: str
    site: str
    scope: str                     # 'in' | 'out'
    guard: str = ''                # one of GUARDS when in scope
    holds: bool = True             # False: the guard is there but can be walked around; say how in `witness`
    witness: str = ''
    why: str = ''
    anchors: list = field(default_factory=list)
    same_as: str = ''              # out of scope because it is another line on the path into this other place
    state: str = ''                # set by the program: out | code | instruction | platform | open | unasked | unverified
    problem: str = ''
    body: str | None = None        # in scope: a hash of the function around the place when the table was pinned
    covers: list | None = None     # a whole file or folder ruled out: the places it held when the table was pinned


@dataclass
class Look:
    """A second, independent look. With a site: search for a guard there, and ask whether the promise, fairly read,
    covers what happens there at all. Without a site: search for a place nobody listed."""
    promise: str
    site: str = ''
    found: bool = False
    why: str = ''
    anchors: list = field(default_factory=list)
    covered: bool = True           # False: the second reader says the promise does not cover what happens at this place
    stands: bool = False           # set by the program: the look found something and its citation checked out
    note: str = ''                 # set by the program: what the finding amounts to
    find: str = ''                 # set by the program: file:line of the other place a search found


@dataclass
class Settled:
    promise: Promise
    verdict: str
    kept_by: list                  # guard kinds over the in-scope sites; ['absence'] when no site is in scope
    reasons: list
    cells: list
    unaccounted: list              # sites the scan found for this effect that no cell speaks to
    through: str = ''              # for left-to-model: OWN_PATH or GENERAL_TOOL
    provisional: str = ''          # for unsettled: the verdict the first look's table gives, before the looks it lacks
