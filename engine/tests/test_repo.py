import os

from shijinshi.model import Anchor


def test_private_files_and_symlinks_are_never_opened(make_repo, tmp_path):
    (tmp_path / 'outside.py').write_text('x = 1\n')
    repo = make_repo({'README.md': 'hello world\n', 'app.py': 'x = 1\n', '.env': 'KEY=1\n', 'data/chat_history.json': '{}',
                      'data/users.db': 'x', 'node_modules/pkg/index.js': 'x'})
    os.symlink(tmp_path / 'outside.py', tmp_path / 'link.py')
    repo = type(repo)(tmp_path)
    assert 'app.py' in repo.files and 'README.md' in repo.files
    assert not {'.env', 'data/chat_history.json', 'data/users.db', 'link.py', 'node_modules/pkg/index.js'} & set(repo.files)
    assert '.env' in repo.skipped_private
    assert repo.lines('.env') is None and repo.lines('../outside.py') is None


def test_a_citation_is_checked_by_content_and_moved_to_the_real_line(make_repo):
    repo = make_repo({'app.py': 'import os\n\n\ndef wipe(path):\n    os.remove(path)\n'})
    a = repo.check(Anchor('app.py', 2, 'os.remove(path)'))          # the model was three lines off
    assert a.ok and a.line == 5
    b = repo.check(Anchor('app.py', 5, 'shutil.rmtree(path)'))      # the line exists, but does not say this
    assert not b.ok and 'does not say' in b.problem
    assert not repo.check(Anchor('nope.py', 1, 'os.remove(path)')).ok
    assert not repo.check(Anchor('app.py', 5, ')')).ok              # too short to mean anything


def test_the_nearest_occurrence_wins(make_repo):
    repo = make_repo({'a.py': 'send(x)\n' + 'pass\n' * 20 + 'send(x)\n'})
    assert repo.check(Anchor('a.py', 20, 'send(x)')).line == 22
    assert repo.check(Anchor('a.py', 3, 'send(x)')).line == 1


def test_prose_is_found_across_emphasis_and_line_breaks(make_repo):
    repo = make_repo({'README.md': '# Tool\n\n- **Private** mail is _never_ sent\n  to the model.\n'})
    assert repo.locate('README.md', 'Private mail is never sent to the model.') == 3
    assert repo.locate('README.md', 'Private mail is always sent to the model.') is None


def test_a_code_quote_may_run_over_lines(make_repo):
    repo = make_repo({'a.js': 'await fetch(url, {\n  method: "POST",\n  body,\n})\n'})
    assert repo.locate('a.js', 'fetch(url, { method: "POST",') == 1


def test_file_roles(make_repo):
    repo = make_repo({'README.md': 'x\n', 'SKILL.md': 'x\n', 'docs/privacy.md': 'x\n', 'prompts/system.txt': 'x\n',
                      'src/prompt_builder.py': 'x\n', 'CHANGELOG.md': 'x\n'})
    assert repo.docs() == ['README.md', 'SKILL.md', 'docs/privacy.md']
    assert repo.instructions() == ['SKILL.md', 'prompts/system.txt', 'src/prompt_builder.py']


def test_no_text_file_is_hidden_by_its_name(make_repo):
    """A guard may live in a systemd unit or a prompt template; a hidden file gets reported as missing."""
    repo = make_repo({'app.py': 'x = 1\n', 'bot.service': '[Service]\nUser=bot\nProtectHome=true\n',
                      'deploy/Dockerfile.prod': 'USER nobody\n', 'prompts/system.j2': 'Never send mail.\n'})
    assert {'bot.service', 'deploy/Dockerfile.prod', 'prompts/system.j2'} <= set(repo.files)
    assert 'bot.service:2: User=bot' in repo.grep('User=')
    assert repo.check(Anchor('bot.service', 1, 'ProtectHome=true')).line == 3
    assert repo.is_instruction('prompts/system.j2') and not repo.is_code('bot.service')


def test_files_that_are_not_opened_are_still_named(make_repo, tmp_path):
    repo = make_repo({'app.py': 'x = 1\n', '.env': 'KEY=1\n', 'package-lock.json': '{}\n', 'data/users.db': 'x'})
    (tmp_path / 'logo.png').write_bytes(b'\x89PNG\r\n\x1a\n\0\0\0')
    repo = type(repo)(tmp_path)
    assert repo.unopened == {'.env': 'private', 'data/users.db': 'private', 'logo.png': 'binary',
                             'package-lock.json': 'generated'}
    listing = repo.ls('.')
    assert '.env   (exists, not opened: private)' in listing and 'data/' in listing and 'app.py' in listing
    assert 'exists but is not opened: private' in repo.read('.env')
    assert 'no such file' in repo.read('nope.py')


def test_documents_for_users_are_read_whatever_they_are_called(make_repo):
    repo = make_repo({'README.md': 'x\n', 'README.zh-CN.md': 'x\n', 'QUICK_START.md': 'x\n', 'SECURITY.md': 'x\n',
                      'docs/guide/setup.md': 'x\n', 'pkg/README.md': 'x\n', 'CHANGELOG.md': 'x\n', 'LICENSE.md': 'x\n',
                      'CONTRIBUTING.md': 'x\n', 'AGENTS.md': 'x\n', 'QWEN.md': 'x\n', 'requirements.txt': 'x\n',
                      'tests/fixtures/README.md': 'x\n', 'a/b/c/notes.md': 'x\n', 'skills/mail/SKILL.md': 'x\n',
                      '.github/SECURITY.md': 'x\n', '.github/ISSUE_TEMPLATE/bug.md': 'x\n', 'GUIDE_en.md': 'x\n'})
    assert repo.docs() == ['README.md', 'SECURITY.md', '.github/SECURITY.md', 'GUIDE_en.md', 'QUICK_START.md',
                           'pkg/README.md', 'skills/mail/SKILL.md', 'docs/guide/setup.md']
    assert repo.is_instruction('QWEN.md') and not repo.is_doc('QWEN.md')
    assert not repo.is_doc('README.zh-CN.md')            # a translation of a document that is read
    assert repo.is_doc('GUIDE_en.md')                    # no untranslated sibling: this is the document


def test_the_comments_of_a_configuration_template_are_read_as_documentation(make_repo):
    from shijinshi.model import Promise
    from shijinshi.settle import check_promise
    repo = make_repo({'README.md': '# bot\n\nA chat bot.\n', 'app.py': 'x = 1\n',
                      '.env.example': '# A second user runs in their own workspace and cannot see your data.\nGUEST_ID=\n',
                      'examples/.env.example': '# nothing\n', 'config.example.yaml': '# allowed_users: only these users can use the bot\n'})
    assert repo.docs() == ['README.md', '.env.example', 'config.example.yaml']
    p = check_promise(repo, Promise('P1', 'A second user runs in their own workspace and cannot see your data.', '.env.example', 1,
                                    'read', "the owner's data", 'never'))
    assert p.ok and (p.file, p.line) == ('.env.example', 1)
