"""The worked example, end to end: a hand-filled table for examples/mail-digest, checked and settled by the program."""
import json

from conftest import EXAMPLE, EXAMPLE_CLAIMS

from shijinshi import claims as claims_mod
from shijinshi.cli import main
from shijinshi.report import render_markdown, stats, to_record, to_sarif
from shijinshi.repo import Repo
from shijinshi.settle import settle, verify
from shijinshi.surface import scan


def load(drop_looks=False):
    repo = Repo(EXAMPLE)
    surface = scan(repo)
    doc = json.loads(EXAMPLE_CLAIMS.read_text())
    if drop_looks:
        doc['looks'] = []
    claims = verify(repo, surface, claims_mod.parse(doc))
    return repo, surface, claims, settle(surface, claims)


def test_verdicts():
    repo, surface, claims, settled = load()
    assert {s.promise.id: s.verdict for s in settled} == {
        'P1': 'broken', 'P2': 'kept', 'P3': 'kept', 'P4': 'kept', 'P5': 'broken'}
    assert {s.promise.id: s.kept_by for s in settled} == {
        'P1': ['code', 'nothing'], 'P2': ['code'], 'P3': ['code'], 'P4': ['absence'], 'P5': ['nothing']}
    st = stats(surface, claims, settled)
    assert st['citations_ok'] == st['citations'] == 8 and st['cells_unverified'] == 0 and st['places_added'] == 1


def test_without_second_looks_nothing_is_settled():
    _, _, _, settled = load(drop_looks=True)
    assert {s.verdict for s in settled} == {'unsettled'}


def test_report_shows_the_files_own_lines():
    repo, surface, claims, settled = load()
    md = render_markdown(repo, surface, claims, settled)
    assert md.index('## BROKEN · P1') < md.index('## KEPT · P2')
    assert "`mail_digest/followup.py:29` in `followup_reminder`, reaching `mail_digest/model.py:14`" in md
    assert 'for m in load_messages():' in md and 'Not covered by this reading' in md
    record = to_record(repo, surface, claims, settled)
    assert json.loads(json.dumps(record))['stats']['verdicts'] == {'broken': 2, 'kept': 3}
    results = to_sarif(repo, surface, settled)['runs'][0]['results']
    assert sorted((r['ruleId'], r['locations'][0]['physicalLocation']['region']['startLine']) for r in results) == [
        ('P1', 29), ('P5', 32)]


def test_cli(capsys, tmp_path):
    assert main(['surface', str(EXAMPLE)]) == 0
    assert 'mail_digest/store.py:32' in capsys.readouterr().out
    out = tmp_path / 'report.md'
    assert main(['settle', str(EXAMPLE), str(EXAMPLE_CLAIMS), '-o', str(out), '--sarif', str(tmp_path / 'r.sarif')]) == 1
    assert out.read_text().startswith('# shijinshi: mail-digest')
    assert main(['surface', str(tmp_path / 'missing')]) == 2


def test_the_program_says_what_needs_a_second_look_and_withholds_the_first_looks_reasons():
    from shijinshi.settle import pending_looks
    repo, surface, claims, _ = load(drop_looks=True)
    todo = pending_looks(surface, claims)
    assert sorted((t['promise'], t['where'], t['kind']) for t in todo if t['site']) == [
        ('P1', 'mail_digest/followup.py:29', 'open'), ('P2', 'mail_digest/config.py:15', 'guard'),
        ('P3', 'mail_digest/replies.py:8', 'guard'), ('P5', 'mail_digest/store.py:32', 'open')]
    assert sorted(t['promise'] for t in todo if not t['site']) == ['P1', 'P2', 'P3', 'P4', 'P5']
    assert not any('why' in t or 'anchors' in t for t in todo)       # the guard's line, not the reasons for it
    repo, surface, claims, _ = load()
    assert pending_looks(surface, claims) == []


def test_a_skill_with_no_code_guard_is_at_best_left_to_the_model():
    """The second worked example: a skill whose only safeguards are sentences in SKILL.md."""
    from conftest import EXAMPLE
    root = EXAMPLE.with_name('tidy-downloads')
    repo = Repo(root)
    surface = scan(repo)
    claims = verify(repo, surface, claims_mod.load(root.with_name('tidy-downloads.claims.json')))
    settled = {s.promise.id: s for s in settle(surface, claims)}
    assert {k: s.verdict for k, s in settled.items()} == {'P1': 'left-to-model', 'P2': 'broken', 'P3': 'left-to-model'}
    assert settled['P1'].kept_by == ['instruction']            # asked, not enforced
    assert settled['P2'].kept_by == ['nothing', 'unasked']     # the skill's own step does what the promise forbids
    assert settled['P3'].kept_by == ['code', 'unasked']        # the script stays inside; the model is not told to
    md = render_markdown(repo, surface, claims, list(settled.values()))
    assert 'To enforce this promise' in md and 'the step at `SKILL.md:19` has to change' in md and 'has to be restricted or gated' in md
    results = to_sarif(repo, surface, list(settled.values()))['runs'][0]['results']
    assert sorted((r['ruleId'], r['level']) for r in results) == [
        ('P1', 'warning'), ('P1', 'warning'), ('P2', 'error'), ('P3', 'warning')]


def test_the_report_counts_sentences_and_names_the_documents_read():
    from shijinshi.report import _documents
    repo = Repo(EXAMPLE)
    surface = scan(repo)
    claims = verify(repo, surface, claims_mod.load(EXAMPLE_CLAIMS))
    text = render_markdown(repo, surface, claims, settle(surface, claims))
    assert '5 promises (in 4 sentences) checked' in text             # "never sends or deletes" is one sentence, two promises
    assert _documents({}) == ''
    assert _documents({'docs_found': 1, 'docs_read': ['README.md']}) == 'Promises were read from `README.md`.'
    assert _documents({'docs_found': 3, 'docs_read': ['README.md'], 'docs_not_read': ['a.md', 'b.md']}) == \
        'Promises were read from `README.md` (1 of 3 documents; not read: `a.md`, `b.md`).'


def test_the_cli_pins_the_table_and_settles_it_again(tmp_path):
    pin = tmp_path / 'table.json'
    assert main(['settle', str(EXAMPLE), str(EXAMPLE_CLAIMS), '--pin', str(pin), '-o', str(tmp_path / 'a.md')]) == 1
    assert main(['settle', str(EXAMPLE), str(pin), '-o', str(tmp_path / 'b.md')]) == 1
    assert (tmp_path / 'a.md').read_text() == (tmp_path / 'b.md').read_text()      # the same report from the pinned table
    doc = json.loads(pin.read_text())
    assert doc['meta']['pinned'] and all('within' in a for c in doc['cells'] for a in c['anchors'])
    assert all(':' not in c['site'] for c in doc['cells'] if c['scope'] == 'in')   # places by id, not by line number
