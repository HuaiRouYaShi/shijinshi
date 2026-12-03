"""The program lists the lines of the documentation that read like assurances; a table must speak to every one."""
import json

from shijinshi import engine, prompts, sentences
from shijinshi.cli import main
from shijinshi.llm import Scripted

SECURITY = """# Security

Some prose about the project.

**Mitigations (Phase 2):**
- Path traversal prevention
- Whitelist approved directories
- File type restrictions

## Install

- Run pip install tidy
- Add it to your MCP client

```
# never shown: code
```

Your files never leave your machine.
"""


def test_a_list_of_protections_and_a_never_are_listed_and_install_steps_are_not(make_repo):
    repo = make_repo({'README.md': SECURITY, 'docs/plans/design.md': '# Security\n- Never send anything anywhere\n'})
    got = [(ln.line, ln.why) for ln in sentences.listed(repo)]
    assert got == [(6, 'under a heading about protection'), (7, 'under a heading about protection'),
                   (8, 'under a heading about protection'), (19, 'says what will or will not happen')]


def test_a_line_is_spoken_to_by_a_promise_a_set_aside_line_a_range_or_a_whole_document(make_repo):
    repo = make_repo({'README.md': SECURITY, 'docs/SECURITY.md': '- ✅ Operation logging for every call\n'})
    promise = {'file': 'README.md', 'line': 7, 'quote': 'Whitelist approved directories'}
    assert [(ln.file, ln.line) for ln in sentences.unspoken(repo, [promise], [])] == [
        ('README.md', 6), ('README.md', 8), ('README.md', 19), ('docs/SECURITY.md', 1)]
    aside = [{'file': 'README.md', 'lines': [5, 9], 'why': 'planned, not built'},
             {'file': 'README.md', 'line': 19, 'quote': 'Your files never leave your machine.', 'why': 'says again'},
             {'file': 'docs/', 'why': 'not addressed to users'}]
    assert sentences.unspoken(repo, [], aside) == []


def test_the_report_and_the_command_name_what_nobody_spoke_to(make_repo, tmp_path, capsys):
    repo = make_repo({'README.md': SECURITY})
    claims = tmp_path / 'claims.json'
    claims.write_text(json.dumps({'promises': [{'id': 'P1', 'quote': 'Your files never leave your machine.',
                                                'file': 'README.md', 'line': 19, 'effect': 'send', 'object': 'files',
                                                'rule': 'never'}]}))
    main(['sentences', str(repo.root), str(claims)])
    todo = json.loads(capsys.readouterr().out)
    assert todo['unspoken'] == 3 and todo['by_document'][0]['under'] == 'Mitigations (Phase 2):'
    main(['settle', str(repo.root), str(claims)])
    report = capsys.readouterr().out
    assert '3 lines of the documentation read like assurances and were not spoken to' in report
    assert '## Not spoken to (3)' in report and 'Whitelist approved directories' in report


def test_lines_no_reading_took_up_are_read_again_on_their_own(make_repo):
    repo = make_repo({'README.md': SECURITY})
    asked = []

    def reader(system, sent):
        if system == prompts.READ and 'took none of them up' in sent[0]['text']:
            asked.append(sent[0]['text'])
            return {'promises': [{'quote': 'Whitelist approved directories', 'file': 'README.md', 'line': 7,
                                  'effect': 'write', 'object': 'attachments', 'rule': 'only',
                                  'safeguard': 'into an approved directory'}],
                    'unreadable': [{'quote': 'Path traversal prevention', 'file': 'README.md', 'line': 6,
                                    'why': 'a name'}]}
        if system == prompts.READ:                  # the first readings take up only the plain sentence
            return {'promises': [{'quote': 'Your files never leave your machine.', 'file': 'README.md', 'line': 19,
                                  'effect': 'send', 'object': 'files', 'rule': 'never'}], 'unreadable': []}
        if system == prompts.WEIGH:
            return {'answer': 'keep', 'why': 'a plain assurance', 'loses': 'their files'}
        return {'repeats': []}

    promises, unreadable, coverage = engine.read_promises(Scripted(reader), repo, 20)
    assert len(asked) == 1 and '(under the heading: Mitigations (Phase 2):)' in asked[0] and '7: - Whitelist' in asked[0]
    assert {p['line'] for p in promises} == {7, 19} and coverage['lines_listed_again'] == 3


def test_the_rows_of_a_threat_table_with_a_mitigation_column_are_listed(make_repo):
    threats = ('# Threat model\n\n### MCP\n\n| Category | Threat | Mitigation | Gap? |\n|---|---|---|---|\n'
               '| Tampering | Hostile mail steers the model | Confirmation prompts show the actual parameters | - |\n\n'
               '| Tool | What it does |\n|---|---|\n| list_mailboxes | Lists the mailboxes of an account |\n')
    repo = make_repo({'docs/THREAT_MODEL.md': threats})
    assert [(ln.line, ln.why) for ln in sentences.listed(repo)] == [(7, 'a row of a table of protections')]
