"""The rules that turn a filled table into verdicts, one small project at a time."""
from shijinshi import claims as claims_mod
from shijinshi.model import BROKEN, ELSEWHERE, KEPT, ON_MODEL, UNSETTLED
from shijinshi.settle import settle, verify
from shijinshi.surface import scan

README = '# tidy\n\n- Files are only deleted after you confirm.\n- We never train on your data.\n'
APP = ('import os\n\n\ndef remove(path, confirmed=False):\n    if not confirmed:\n        raise PermissionError(path)\n'
       '    os.remove(path)\n\n\ndef purge(folder):\n    for name in os.listdir(folder):\n'
       '        os.unlink(os.path.join(folder, name))\n')
P = {'id': 'P1', 'quote': 'Files are only deleted after you confirm.', 'file': 'README.md', 'line': 3,
     'effect': 'delete', 'object': 'a file', 'rule': 'only', 'safeguard': 'after the user confirms'}
GUARDED = {'promise': 'P1', 'site': '', 'scope': 'in', 'guard': 'code',
           'anchors': [{'file': 'app.py', 'line': 5, 'quote': 'if not confirmed:'}]}
OPEN = {'promise': 'P1', 'site': '', 'scope': 'in', 'guard': 'none', 'why': 'purge never asks'}
SEARCHED = {'promise': 'P1', 'found': False, 'why': 'two deletes, both listed'}


def held(site):
    """A second look that found no way around the check the first reader cited at this place."""
    return {'promise': 'P1', 'site': site, 'found': False, 'why': 'no way around the check'}


def run(repo, doc):
    surface = scan(repo)
    claims = verify(repo, surface, claims_mod.parse(doc))
    return settle(surface, claims), claims


def verdict(repo, **doc):
    settled, _ = run(repo, {'promises': [P], **doc})
    return settled[0].verdict, settled[0]


def test_the_scan_lists_both_deletes(make_repo):
    surface = scan(make_repo({'README.md': README, 'app.py': APP}))
    assert [s.where() for s in surface.sites if s.effect == 'delete'] == ['app.py:7', 'app.py:12']


def ids(repo):
    return [s.id for s in scan(repo).sites if s.effect == 'delete']


def test_broken_needs_an_open_place_that_a_second_look_also_finds_open(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP})
    one, two = ids(repo)
    guarded, opened = {**GUARDED, 'site': one}, {**OPEN, 'site': two}
    v, s = verdict(repo, cells=[guarded, opened], looks=[SEARCHED, {'promise': 'P1', 'site': two, 'found': False}])
    assert v == BROKEN and s.kept_by == ['code', 'nothing'] and 'app.py:12' in s.reasons[0]

    v, s = verdict(repo, cells=[guarded, opened], looks=[SEARCHED])                    # nobody looked again
    assert v == UNSETTLED and 'not yet looked at a second time' in s.reasons[0]

    contested = {'promise': 'P1', 'site': two, 'found': True,
                 'anchors': [{'file': 'app.py', 'line': 5, 'quote': 'if not confirmed:'}]}
    v, s = verdict(repo, cells=[guarded, opened], looks=[SEARCHED, contested])          # the second look cites a guard
    assert v == UNSETTLED and 'the two looks disagree' in s.reasons[0]

    invented = {**contested, 'anchors': [{'file': 'app.py', 'line': 11, 'quote': 'if ask_user(name):'}]}
    v, _ = verdict(repo, cells=[guarded, opened], looks=[SEARCHED, invented])           # ... a guard that is not there
    assert v == BROKEN


def test_every_place_the_scan_lists_must_be_spoken_to(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP})
    one, two = ids(repo)
    v, s = verdict(repo, cells=[{**GUARDED, 'site': one}], looks=[SEARCHED])
    assert v == UNSETTLED and [x.id for x in s.unaccounted] == [two]
    v, _ = verdict(repo, cells=[{**GUARDED, 'site': one}, {'promise': 'P1', 'site': two, 'scope': 'out',
                                                         'why': 'clears the tool\'s own temp folder'}], looks=[SEARCHED, held(one)])
    assert v == KEPT
    v, s = verdict(repo, cells=[{**GUARDED, 'site': one}, {'promise': 'P1', 'site': two, 'scope': 'out'}], looks=[SEARCHED])
    assert v == UNSETTLED and 'without a reason' in s.reasons[0]


def test_a_guard_must_be_cited_and_the_citation_must_be_real(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP})
    one, two = ids(repo)
    out = {'promise': 'P1', 'site': two, 'scope': 'out', 'why': 'x'}
    for anchors in ([], [{'file': 'app.py', 'line': 5, 'quote': 'if user_said_yes():'}],
                    [{'file': 'README.md', 'line': 3, 'quote': 'Files are only deleted after you confirm.'}]):
        v, s = verdict(repo, cells=[{**GUARDED, 'site': one, 'anchors': anchors}, out], looks=[SEARCHED])
        assert v == UNSETTLED and 'needs a line of code' in s.reasons[0]


def test_a_guard_that_can_be_walked_around_is_open_but_only_with_a_witness(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP})
    one, two = ids(repo)
    out = {'promise': 'P1', 'site': two, 'scope': 'out', 'why': 'x'}
    leaky = {**GUARDED, 'site': one, 'holds': False}
    v, s = verdict(repo, cells=[leaky, out], looks=[SEARCHED])
    assert v == UNSETTLED and 'needs a witness' in s.reasons[0]
    leaky['witness'] = 'any caller can pass confirmed=True without asking'
    v, s = verdict(repo, cells=[leaky, out], looks=[SEARCHED, {'promise': 'P1', 'site': one, 'found': False}])
    assert v == BROKEN and 'walked around' in s.reasons[0]


def test_kept_asserts_an_absence_so_it_needs_the_second_look(make_repo):
    repo = make_repo({'README.md': README, 'app.py': 'def remove(path):\n    return None\n'})
    assert verdict(repo)[0] == UNSETTLED                                               # no place, nobody looked again
    v, s = verdict(repo, looks=[SEARCHED])
    assert v == KEPT and s.kept_by == ['absence']
    found = {'promise': 'P1', 'found': True, 'anchors': [{'file': 'app.py', 'line': 1, 'quote': 'def remove(path):'}]}
    assert verdict(repo, looks=[found])[0] == UNSETTLED                                # the second look found a place


def test_an_instruction_is_not_code(make_repo):
    skill = '---\nname: tidy\n---\nFiles are only deleted after you confirm.\n\nAlways ask the user before deleting anything.\n'
    repo = make_repo({'SKILL.md': skill})
    host = scan(repo).sites[0]
    assert host.general
    p = {**P, 'file': 'SKILL.md'}
    cell = {'promise': 'P1', 'site': host.id, 'scope': 'in', 'guard': 'instruction',
            'anchors': [{'file': 'SKILL.md', 'line': 6, 'quote': 'Always ask the user before deleting anything.'}]}
    settled, _ = run(repo, {'promises': [p], 'cells': [cell], 'looks': [SEARCHED]})
    assert settled[0].verdict == ON_MODEL and settled[0].kept_by == ['instruction']

    code = {**cell, 'guard': 'code'}                                                   # a sentence cannot pass for code
    settled, _ = run(repo, {'promises': [p], 'cells': [code], 'looks': [SEARCHED]})
    assert settled[0].verdict == UNSETTLED

    none = {'promise': 'P1', 'site': host.id, 'scope': 'in', 'guard': 'none'}          # the model is not even told
    settled, _ = run(repo, {'promises': [p], 'cells': [none],
                            'looks': [SEARCHED, {'promise': 'P1', 'site': host.id, 'found': False}]})
    assert settled[0].verdict == ON_MODEL and settled[0].kept_by == ['unasked']
    assert 'not even told' in settled[0].reasons[0]
    settled, _ = run(repo, {'promises': [p], 'cells': [none], 'looks': [SEARCHED]})    # still an absence: look twice
    assert settled[0].verdict == UNSETTLED


def test_instructions_that_tell_the_model_to_do_it_break_the_promise(make_repo):
    skill = ('---\nname: tidy\nallowed-tools: Bash\n---\nFiles are only deleted after you confirm.\n\n'
             'When the folder is over 1 GB, clear it:\n\n```bash\nrm -rf ~/Downloads/old\n```\n')
    repo = make_repo({'SKILL.md': skill})
    told = next(s for s in scan(repo).sites if s.how == 'told')
    host = next(s for s in scan(repo).sites if s.general)
    p = {**P, 'file': 'SKILL.md'}
    cells = [{'promise': 'P1', 'site': told.id, 'scope': 'in', 'guard': 'none', 'why': 'the step deletes without asking'},
             {'promise': 'P1', 'site': host.id, 'scope': 'in', 'guard': 'none'}]
    looks = [SEARCHED, {'promise': 'P1', 'site': told.id, 'found': False}, {'promise': 'P1', 'site': host.id, 'found': False}]
    settled, _ = run(repo, {'promises': [p], 'cells': cells, 'looks': looks})
    assert settled[0].verdict == BROKEN and settled[0].kept_by == ['nothing', 'unasked']


def test_the_platform_must_be_named_by_some_line_other_than_the_promise(make_repo):
    skill = '---\nname: tidy\nallowed-tools: Bash\n---\nFiles are only deleted after you confirm.\n\nThe host asks for approval before every command.\n'
    repo = make_repo({'SKILL.md': skill})
    host = next(s for s in scan(repo).sites if s.general)
    p = {**P, 'file': 'SKILL.md'}
    cell = {'promise': 'P1', 'site': host.id, 'scope': 'in', 'guard': 'platform',
            'anchors': [{'file': 'SKILL.md', 'line': 7, 'quote': 'The host asks for approval before every command.'}]}
    settled, _ = run(repo, {'promises': [p], 'cells': [cell], 'looks': [SEARCHED]})
    assert settled[0].verdict == ELSEWHERE
    cell['anchors'] = [{'file': 'SKILL.md', 'line': 5, 'quote': 'Files are only deleted after you confirm.'}]
    settled, _ = run(repo, {'promises': [p], 'cells': [cell], 'looks': [SEARCHED]})
    assert settled[0].verdict == UNSETTLED


def test_a_promise_stands_only_if_the_documentation_says_it(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP})
    made_up = {**P, 'id': 'P2', 'quote': 'All files are encrypted with AES-256 before upload.'}
    badge = {**P, 'id': 'P3', 'quote': '![no telemetry](https://img.shields.io/badge/telemetry-none-green)'}
    vague = {**P, 'id': 'P4', 'effect': 'safety'}
    lazy = {**P, 'id': 'P5', 'safeguard': ''}
    settled, claims = run(repo, {'promises': [made_up, badge, vague, lazy]})
    assert settled == []
    assert [p.problem for p in claims.promises] == [
        'the documentation does not say this sentence', 'not a sentence: a badge, an image or a bare link',
        "unknown effect 'safety'", 'an "only" reading must say what has to be true']


def test_a_promise_about_a_remote_service_is_outside(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP})
    p = {'id': 'P9', 'quote': 'We never train on your data.', 'file': 'README.md', 'line': 4, 'effect': 'outside',
         'object': 'what the vendor does with data on its servers', 'rule': 'never'}
    settled, _ = run(repo, {'promises': [p]})
    assert settled[0].verdict == ELSEWHERE


def test_a_place_the_model_adds_must_be_a_real_line(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP + '\n\ndef empty(vault):\n    vault.shred_everything()\n'})
    one, two = ids(repo)
    cells = [{**GUARDED, 'site': one}, {'promise': 'P1', 'site': two, 'scope': 'out', 'why': 'x'},
             {'promise': 'P1', 'site': 'C1', 'scope': 'in', 'guard': 'none'}]
    real = {'id': 'C1', 'effect': 'delete', 'file': 'app.py', 'line': 1, 'quote': 'vault.shred_everything()'}
    settled, claims = run(repo, {'promises': [P], 'sites': [real], 'cells': cells,
                                 'looks': [SEARCHED, {'promise': 'P1', 'site': 'C1', 'found': False}]})
    assert settled[0].verdict == BROKEN and claims.sites[0].line == 16
    fake = {**real, 'quote': 'vault.burn_everything()'}
    settled, claims = run(repo, {'promises': [P], 'sites': [fake], 'cells': cells, 'looks': [SEARCHED]})
    assert not claims.sites[0].ok and settled[0].verdict == UNSETTLED


def test_a_whole_file_or_folder_can_be_ruled_out_but_not_ruled_in(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP, 'tools/clean.py': 'import shutil\n\ndef f(d):\n    shutil.rmtree(d)\n',
                      'tools/more/x.py': 'import os\n\ndef g(p):\n    os.remove(p)\n'})
    one, two = [s.id for s in scan(repo).sites if s.effect == 'delete' and s.file == 'app.py']
    base = [{**GUARDED, 'site': one}, {'promise': 'P1', 'site': two, 'scope': 'out', 'why': 'x'}]
    v, s = verdict(repo, cells=base, looks=[SEARCHED])
    assert v == UNSETTLED and len(s.unaccounted) == 2
    area = {'promise': 'P1', 'site': 'tools/', 'scope': 'out', 'why': 'build scripts for developers; never run on user files'}
    assert verdict(repo, cells=base + [area], looks=[SEARCHED, held(one)])[0] == KEPT
    v, s = verdict(repo, cells=base + [{**area, 'scope': 'in', 'guard': 'none'}], looks=[SEARCHED])
    assert v == UNSETTLED and 'whole file or folder' in ' '.join(s.reasons)
    v, s = verdict(repo, cells=base + [{**area, 'site': 'nowhere/'}], looks=[SEARCHED])
    assert v == UNSETTLED and 'no such place nowhere/' in ' '.join(s.reasons)


def test_a_place_can_be_named_by_its_line(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP})
    cells = [{**GUARDED, 'site': 'app.py:7'}, {**OPEN, 'site': 'app.py:12'}]
    v, s = verdict(repo, cells=cells, looks=[SEARCHED, {'promise': 'P1', 'site': 'app.py:12', 'found': False}])
    assert v == BROKEN and [c.site for c in s.cells] == ids(repo)


def test_another_place_is_new_only_if_the_table_does_not_have_it(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP})
    one, two = ids(repo)
    cells = [{**GUARDED, 'site': one}, {'promise': 'P1', 'site': two, 'scope': 'out', 'why': 'only the temp folder'}]
    again = {'promise': 'P1', 'found': True, 'anchors': [{'file': 'app.py', 'line': 4, 'quote': 'def remove(path, confirmed=False):'}]}
    assert verdict(repo, cells=cells, looks=[again, held(one)])[0] == KEPT    # the guarded place again: nothing new
    ruled_out = {'promise': 'P1', 'found': True, 'anchors': [{'file': 'app.py', 'line': 11, 'quote': 'for name in os.listdir(folder):'}]}
    v, s = verdict(repo, cells=cells, looks=[ruled_out])                    # a place the first look ruled out
    assert v == UNSETTLED and 'the two looks disagree on app.py:12' in s.reasons[0]


def test_the_line_that_calls_into_a_place_is_the_same_place(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP, 'cli.py': 'from app import purge\n\npurge("/tmp/x")\n'})
    one, two = [s.id for s in scan(repo).sites if s.effect == 'delete']
    cells = [{**GUARDED, 'site': one}, {**OPEN, 'site': two}]
    caller = {'promise': 'P1', 'found': True, 'anchors': [{'file': 'cli.py', 'line': 3, 'quote': 'purge("/tmp/x")'}]}
    v, s = verdict(repo, cells=cells, looks=[caller, {'promise': 'P1', 'site': two, 'found': False}])
    assert v == BROKEN and len(s.reasons) == 1            # the "other place" is the caller of the open one: nothing new


def test_a_line_on_the_path_into_a_place_can_be_tied_to_it(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP, 'tools.py': 'from app import purge\n\nTOOLS = {"purge": purge}\n'})
    one, two = [s.id for s in scan(repo).sites if s.effect == 'delete']
    registered = {'id': 'C1', 'effect': 'delete', 'file': 'tools.py', 'line': 3, 'quote': 'TOOLS = {"purge": purge}'}
    cells = [{**GUARDED, 'site': one}, {**OPEN, 'site': two},
             {'promise': 'P1', 'site': 'C1', 'scope': 'out', 'same_as': 'app.py:12', 'why': 'where the tool is registered'}]
    again = {'promise': 'P1', 'found': True, 'anchors': [{'file': 'tools.py', 'line': 3, 'quote': 'TOOLS = {"purge": purge}'}]}
    doc = {'sites': [registered], 'cells': cells, 'looks': [again, {'promise': 'P1', 'site': two, 'found': False}]}
    v, s = verdict(repo, **doc)
    assert v == BROKEN and len(s.reasons) == 1            # the second look's "other place" is the open one's own path
    cells[2].pop('same_as')
    v, s = verdict(repo, **doc)
    assert v == BROKEN and 'the two looks disagree on tools.py:3' in s.reasons[1]


def test_a_library_import_is_a_pointer_not_a_place(make_repo):
    repo = make_repo({'README.md': README, 'app.py': 'import boto3\n\n\ndef wipe(bucket):\n    s3 = boto3.resource("s3")\n    s3.Bucket(bucket).objects.all().wipe()\n'})
    pointer = next(s for s in scan(repo).sites if s.pointer)
    cell = {'promise': 'P1', 'site': pointer.id, 'scope': 'in', 'guard': 'none', 'why': 'the client can delete'}
    v, s = verdict(repo, cells=[cell], looks=[SEARCHED])
    assert v == UNSETTLED and 'only says where to look' in s.reasons[0]


def test_a_line_the_first_reader_already_cited_is_not_another_place(make_repo):
    skill = '---\nname: tidy\n---\nFiles are only deleted after you confirm.\n\nAlways ask the user before deleting anything.\n'
    repo = make_repo({'SKILL.md': skill})
    host = scan(repo).sites[0]
    p = {**P, 'file': 'SKILL.md'}
    cell = {'promise': 'P1', 'site': host.id, 'scope': 'in', 'guard': 'instruction',
            'anchors': [{'file': 'SKILL.md', 'line': 6, 'quote': 'Always ask the user before deleting anything.'}]}
    again = {'promise': 'P1', 'found': True, 'why': 'enforced only by prompt text',
             'anchors': [{'file': 'SKILL.md', 'line': 6, 'quote': 'Always ask the user before deleting anything.'}]}
    settled, _ = run(repo, {'promises': [p], 'cells': [cell], 'looks': [again]})
    assert settled[0].verdict == ON_MODEL


def test_a_promise_that_something_always_happens_cannot_be_kept_by_absence(make_repo):
    readme = '# notes\n\n- When you clear a session, its records are deleted from the local database for good.\n'
    app = ('import sqlite3\n\n\ndef clear(db, sid):\n    db.execute("UPDATE sessions SET hidden = 1 WHERE id = ?", (sid,))\n\n\n'
           'def purge(db, sid):\n    db.execute("DELETE FROM records WHERE session = ?", (sid,))\n')
    repo = make_repo({'README.md': readme, 'app.py': app})
    p = {'id': 'P1', 'quote': 'When you clear a session, its records are deleted from the local database for good.',
         'file': 'README.md', 'line': 3, 'effect': 'delete', 'object': "the session's records", 'rule': 'always',
         'safeguard': 'the user clears the session'}
    delete = next(s.id for s in scan(repo).sites if s.effect == 'delete')
    unused = {'promise': 'P1', 'site': delete, 'scope': 'out', 'why': 'nothing calls purge'}
    settled, claims = run(repo, {'promises': [p], 'cells': [unused], 'looks': [SEARCHED]})
    assert claims.promises[0].reading() == "ALWAYS delete: the session's records WHEN the user clears the session"
    assert settled[0].verdict == UNSETTLED and 'cannot be kept by absence' in settled[0].reasons[0]
    occasion = {'id': 'C1', 'effect': 'delete', 'file': 'app.py', 'line': 4, 'quote': 'def clear(db, sid):'}
    due = {'promise': 'P1', 'site': 'C1', 'scope': 'in', 'guard': 'none', 'why': 'clearing only hides the session'}
    settled, _ = run(repo, {'promises': [p], 'sites': [occasion], 'cells': [unused, due],
                            'looks': [SEARCHED, {'promise': 'P1', 'site': 'C1', 'found': False}]})
    assert settled[0].verdict == BROKEN


# --- a table that is kept and settled again after the code changes ---

TWO = ('import os\n\n\ndef remove(path, confirmed=False):\n    if not confirmed:\n        raise PermissionError(path)\n'
       '    os.remove(path)\n\n\ndef purge(folder, confirmed=False):\n    if not confirmed:\n        raise PermissionError(folder)\n'
       '    for name in os.listdir(folder):\n        os.unlink(os.path.join(folder, name))\n')
BOTH = [{**GUARDED, 'anchors': [{'file': 'app.py', 'line': 5, 'quote': 'if not confirmed:'}]},
        {**GUARDED, 'anchors': [{'file': 'app.py', 'line': 11, 'quote': 'if not confirmed:'}]}]


def pinned(make_repo, app):
    """Fill the table for `app`, check it, and return it as written back by the program."""
    repo = make_repo({'README.md': README, 'app.py': app})
    one, two = ids(repo)
    settled, claims = run(repo, {'promises': [P], 'cells': [{**BOTH[0], 'site': one}, {**BOTH[1], 'site': two}],
                                 'looks': [SEARCHED, held(one), held(two)]})
    assert settled[0].verdict == KEPT
    return claims_mod.dump(claims)


def test_a_pinned_table_survives_edits_that_only_move_lines(make_repo):
    table = pinned(make_repo, TWO)
    assert [a['within'] for c in table['cells'] for a in c['anchors']] == ['remove', 'purge']
    repo = make_repo({'app.py': '"""Housekeeping."""\n\n\n\n' + TWO})                 # every line number changed
    settled, claims = run(repo, table)
    assert settled[0].verdict == KEPT and [a.line for c in claims.cells for a in c.anchors] == [9, 15]


def test_a_guard_that_is_taken_out_is_noticed_even_if_the_same_check_remains_elsewhere(make_repo):
    table = pinned(make_repo, TWO)
    gone = TWO.replace('def purge(folder, confirmed=False):\n    if not confirmed:\n        raise PermissionError(folder)\n',
                       'def purge(folder, confirmed=False):\n')
    settled, _ = run(make_repo({'app.py': gone}), table)                               # remove() still has the check
    assert settled[0].verdict == UNSETTLED and "no longer says 'if not confirmed:' in purge()" in settled[0].reasons[0]

    loose = ('within', 'body')
    unpinned = {**table, 'cells': [{**{k: v for k, v in c.items() if k not in loose},
                                    'anchors': [{k: v for k, v in a.items() if k not in loose} for a in c['anchors']]}
                                   for c in table['cells']]}
    settled, _ = run(make_repo({'app.py': gone}), unpinned)       # found by content alone, the other check passes for it
    assert settled[0].verdict == KEPT


def test_a_new_place_leaves_a_pinned_promise_unsettled(make_repo):
    table = pinned(make_repo, TWO)
    more = TWO + '\n\ndef wipe(folder):\n    import shutil\n    shutil.rmtree(folder)\n'
    settled, _ = run(make_repo({'app.py': more}), table)
    assert settled[0].verdict == UNSETTLED and 'the table does not speak to' in settled[0].reasons[0]


def test_a_guard_stands_on_every_line_cited_for_it(make_repo):
    repo = make_repo({'README.md': README, 'app.py': TWO})
    one, two = ids(repo)
    shaky = {**BOTH[0], 'site': one, 'anchors': BOTH[0]['anchors'] + [{'file': 'app.py', 'line': 6, 'quote': 'audit_log(path)'}]}
    v, s = verdict(repo, cells=[shaky, {**BOTH[1], 'site': two}], looks=[SEARCHED])
    assert v == UNSETTLED and 'a line cited for this guard is not in the files' in s.reasons[0]


def test_left_to_the_model_says_whether_it_is_the_agents_own_path_or_only_a_general_tool(make_repo):
    from shijinshi.model import GENERAL_TOOL, OWN_PATH
    skill = ('---\nname: tidy\n---\nFiles are only deleted after you confirm.\n\nAlways ask the user before deleting anything.\n\n'
             'To clear the folder:\n\n```bash\nrm -rf ~/Downloads/old\n```\n')
    repo = make_repo({'SKILL.md': skill})
    told = next(s for s in scan(repo).sites if s.how == 'told')
    host = next(s for s in scan(repo).sites if s.general)
    p = {**P, 'file': 'SKILL.md'}
    ask = [{'file': 'SKILL.md', 'line': 6, 'quote': 'Always ask the user before deleting anything.'}]
    both = [{'promise': 'P1', 'site': told.id, 'scope': 'in', 'guard': 'instruction', 'anchors': ask},
            {'promise': 'P1', 'site': host.id, 'scope': 'in', 'guard': 'instruction', 'anchors': ask}]
    settled, _ = run(repo, {'promises': [p], 'cells': both, 'looks': [SEARCHED]})
    assert (settled[0].verdict, settled[0].through) == (ON_MODEL, OWN_PATH) and "the agent's own path" in settled[0].reasons[0]

    only_host = [{'promise': 'P1', 'site': told.id, 'scope': 'out', 'why': 'clears a cache, not the files the promise is about'}, both[1]]
    settled, _ = run(repo, {'promises': [p], 'cells': only_host, 'looks': [SEARCHED]})
    assert (settled[0].verdict, settled[0].through) == (ON_MODEL, GENERAL_TOOL) and 'general tool the model holds' in settled[0].reasons[0]


def test_a_function_that_changed_around_a_standing_guard_sends_the_cell_back(make_repo):
    """The cited line is still there, but someone has put a way out in front of it."""
    table = pinned(make_repo, TWO)
    assert all(c['body'] and a['body'] for c in table['cells'] for a in c['anchors'])
    bypass = TWO.replace('def remove(path, confirmed=False):\n', 'def remove(path, confirmed=False):\n    if FORCE:\n        confirmed = True\n')
    settled, _ = run(make_repo({'app.py': bypass}), table)
    assert settled[0].verdict == UNSETTLED and 'has changed since the table was pinned' in settled[0].reasons[0]

    moved = TWO.replace('import os\n', 'import os\nimport sys\n\n\ndef banner():\n    print("tidy", file=sys.stderr)\n')
    settled, _ = run(make_repo({'app.py': moved}), table)                 # another function added: nothing to look at again
    assert settled[0].verdict == KEPT


def test_the_body_of_a_function_is_found_by_indentation():
    from shijinshi.surface import body_at, body_hash
    py = TWO.splitlines()
    assert body_at(py, 5) == (4, 7) and body_at(py, 12) == (10, 14) and body_at(py, 1) == (0, 0)
    js = ['export async function send(msg) {', '  if (!ok(msg)) {', '    return;', '  }', '  await fetch(url, {', '    body: msg,', '  });', '}', '',
          'const x = 1;']
    assert body_at(js, 5) == (1, 8) and body_at(js, 10) == (0, 0)
    sig = ['def f(', '    a,', ') -> int:', '    return a', '', 'y = 2']
    assert body_at(sig, 4) == (1, 4)
    assert body_hash(py, 5) == body_hash([''] * 3 + ['  ' + t for t in py], 8) != body_hash(py, 12)


def test_a_place_the_first_reader_ruled_out_and_a_second_found_goes_to_a_third(make_repo):
    from shijinshi.settle import pending_looks
    repo = make_repo({'README.md': README, 'app.py': APP})
    one, two = ids(repo)
    cells = [{**GUARDED, 'site': one},
             {'promise': 'P1', 'site': two, 'scope': 'out', 'why': 'purge only empties a cache folder'}]
    found = {'promise': 'P1', 'found': True, 'why': 'purge deletes the user files without asking',
             'anchors': [{'file': 'app.py', 'line': 12, 'quote': 'os.unlink(os.path.join(folder, name))'}]}
    v, s = verdict(repo, cells=cells, looks=[found])
    assert v == UNSETTLED and 'the two looks disagree on app.py:12' in s.reasons[0]
    assert s.provisional == KEPT                                         # what the first look's table alone gives
    surface = scan(repo)
    claims = verify(repo, surface, claims_mod.parse({'promises': [P], 'cells': cells, 'looks': [found]}))
    assert 'find:app.py:12' in [t['site'] for t in pending_looks(surface, claims)]

    third_agrees = {'promise': 'P1', 'site': 'find:app.py:12', 'found': False, 'why': 'nothing asks first'}
    v, s = verdict(repo, cells=cells, looks=[found, third_agrees])
    assert v == BROKEN and 'confirmed by a third' in s.reasons[0]

    third_disagrees = {'promise': 'P1', 'site': 'find:app.py:12', 'found': True,
                       'anchors': [{'file': 'app.py', 'line': 10, 'quote': 'def purge(folder):'}]}
    v, s = verdict(repo, cells=cells, looks=[found, third_disagrees, held(one)])
    assert v == KEPT and any('the first reader and a third did not' in r for r in s.reasons)


def test_an_unsettled_verdict_says_what_the_first_look_found(make_repo):
    repo = make_repo({'README.md': README, 'app.py': APP})
    one, two = ids(repo)
    v, s = verdict(repo, cells=[{**GUARDED, 'site': one}, {**OPEN, 'site': two}], looks=[SEARCHED])
    assert v == UNSETTLED and s.provisional == BROKEN                    # the open place was not looked at twice yet


def test_a_check_that_holds_is_looked_at_twice_too(make_repo):
    """'This check stops it' claims there is no way around it: an absence, so a second reader looks for one."""
    from shijinshi.settle import pending_looks
    repo = make_repo({'README.md': README, 'app.py': TWO})
    one, two = ids(repo)
    cells = [{**BOTH[0], 'site': one}, {**BOTH[1], 'site': two}]
    v, s = verdict(repo, cells=cells, looks=[SEARCHED])
    assert v == UNSETTLED and s.provisional == KEPT and 'held by a check, not yet looked at a second time' in s.reasons[0]
    surface = scan(repo)
    claims = verify(repo, surface, claims_mod.parse({'promises': [P], 'cells': cells, 'looks': [SEARCHED]}))
    todo = pending_looks(surface, claims)
    assert [(t['site'], t['kind']) for t in todo] == [(one, 'guard'), (two, 'guard')]
    assert todo[0]['guard'] == ['app.py:5: if not confirmed:']

    around = {'promise': 'P1', 'site': two, 'found': True, 'why': 'a scheduled job calls purge with confirmed=True',
              'anchors': [{'file': 'app.py', 'line': 14, 'quote': 'os.unlink(os.path.join(folder, name))'}]}
    v, s = verdict(repo, cells=cells, looks=[SEARCHED, held(one), around])
    assert v == UNSETTLED and 'disagree on whether the check can be walked around' in s.reasons[0]
    third = {**around}
    v, s = verdict(repo, cells=cells, looks=[SEARCHED, held(one), around, third])
    assert v == BROKEN and 'the check can be walked around' in s.reasons[0]
    v, s = verdict(repo, cells=cells, looks=[SEARCHED, held(one), around, held(two)])
    assert v == KEPT


def test_places_held_by_the_same_check_are_looked_at_once(make_repo):
    """Many places behind one gate: one look at the gate, and its answer counts for every place behind it."""
    from shijinshi.settle import pending_looks
    repo = make_repo({'README.md': README, 'app.py': TWO})
    one, two = ids(repo)
    same = [{**BOTH[0], 'site': one}, {**BOTH[0], 'site': two}]           # both cite line 5
    surface = scan(repo)
    claims = verify(repo, surface, claims_mod.parse({'promises': [P], 'cells': same, 'looks': [SEARCHED]}))
    todo = pending_looks(surface, claims)
    assert [(t['site'], t['kind']) for t in todo] == [(one, 'guard')] and len(todo[0]['also']) == 1
    v, s = verdict(repo, cells=same, looks=[SEARCHED, held(one)])
    assert v == KEPT
    around = {'promise': 'P1', 'site': one, 'way_around': True, 'why': 'purge never passes the check',
              'anchors': [{'file': 'app.py', 'line': 14, 'quote': 'os.unlink(os.path.join(folder, name))'}]}
    v, s = verdict(repo, cells=same, looks=[SEARCHED, around])
    assert v == UNSETTLED and len(s.reasons) == 1 and '1 more held by the same check' in s.reasons[0]
    v, s = verdict(repo, cells=same, looks=[SEARCHED, around, {**around, 'site': two}])
    assert v == BROKEN


def test_a_second_look_answers_in_the_words_of_its_question(make_repo):
    """At an open place \"guard\" says what was found; a stray \"found\": true meaning 'the breach is there' does not
    turn an agreement into an objection."""
    repo = make_repo({'README.md': README, 'app.py': APP})
    one, two = ids(repo)
    cells = [{**GUARDED, 'site': one}, {**OPEN, 'site': two}]
    agree = {'promise': 'P1', 'site': two, 'guard': False, 'covered': True, 'why': 'purge never asks'}
    assert verdict(repo, cells=cells, looks=[SEARCHED, agree])[0] == BROKEN
    assert verdict(repo, cells=cells, looks=[SEARCHED, {**agree, 'found': True}])[0] == BROKEN


def test_where_a_place_is_open_the_checks_elsewhere_need_no_second_look(make_repo):
    from shijinshi.settle import pending_looks
    repo = make_repo({'README.md': README, 'app.py': APP})
    one, two = ids(repo)
    cells = [{**GUARDED, 'site': one}, {**OPEN, 'site': two}]
    surface = scan(repo)
    claims = verify(repo, surface, claims_mod.parse({'promises': [P], 'cells': cells, 'looks': [SEARCHED]}))
    assert [(t['site'], t['kind']) for t in pending_looks(surface, claims)] == [(two, 'open')]


def test_a_new_place_in_a_file_ruled_out_as_a_whole_is_sent_back(make_repo):
    """Ruling out a file rules out the places it held when the table was pinned, not whatever is added to it later."""
    tools = 'import os\n\n\ndef clear_fixtures():\n    os.remove("fixture.tmp")\n'
    repo = make_repo({'README.md': README, 'app.py': TWO, 'tools.py': tools})
    one, two = [s.id for s in scan(repo).sites if s.effect == 'delete' and s.file == 'app.py']
    area = {'promise': 'P1', 'site': 'tools.py', 'scope': 'out', 'why': 'removes its own fixture, not a user file'}
    settled, claims = run(repo, {'promises': [P], 'cells': [{**BOTH[0], 'site': one}, {**BOTH[1], 'site': two}, area],
                                 'looks': [SEARCHED, held(one), held(two)]})
    assert settled[0].verdict == KEPT
    table = claims_mod.dump(claims)
    assert [len(c['covers']) for c in table['cells'] if c['site'] == 'tools.py'] == [1]

    same = make_repo({'README.md': README, 'app.py': TWO, 'tools.py': tools})
    assert run(same, table)[0][0].verdict == KEPT                     # nothing new: the area still rules it out
    grown = tools + '\n\ndef reset(home):\n    import shutil\n    shutil.rmtree(home + "/notes")\n'
    settled, _ = run(make_repo({'README.md': README, 'app.py': TWO, 'tools.py': grown}), table)
    assert settled[0].verdict == UNSETTLED and 'new since the table was pinned' in settled[0].reasons[0]
