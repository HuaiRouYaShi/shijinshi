from conftest import EXAMPLE

from shijinshi.repo import Repo
from shijinshi.surface import enclosing, scan


def test_each_caller_of_a_shared_wrapper_is_its_own_row():
    surface = scan(Repo(EXAMPLE))
    through = sorted(s.where() for s in surface.sites if s.sink == 'mail_digest/model.py:14')
    assert through == ['mail_digest/digest.py:10', 'mail_digest/followup.py:29', 'mail_digest/replies.py:5']
    assert not any(s.where() == 'mail_digest/model.py:14' for s in surface.sites)   # the wrapper line itself is not a row
    delete = [s for s in surface.sites if s.effect == 'delete']
    assert [(s.where(), s.within) for s in delete] == [('mail_digest/store.py:32', 'delete_digest')]


def test_ids_are_stable(make_repo):
    a, b = scan(Repo(EXAMPLE)), scan(Repo(EXAMPLE))
    assert [(s.id, s.where(), s.effect) for s in a.sites] == [(s.id, s.where(), s.effect) for s in b.sites]


def test_comments_and_tests_are_not_places(make_repo):
    repo = make_repo({'app.py': '# os.remove(path)\nimport os\n\ndef f(p):\n    os.remove(p)\n',
                      'tests/test_app.py': 'import os\nos.remove("x")\n'})
    assert [s.where() for s in scan(repo).sites] == ['app.py:5']
    assert 'tests/test_app.py:2' in [s.where() for s in scan(repo, include_tests=True).sites]


def test_a_skill_that_does_not_restrict_the_host_leaves_a_general_tool_in_the_models_hands(make_repo):
    repo = make_repo({'SKILL.md': '---\nname: tidy\ndescription: tidies folders\n---\nAlways ask before deleting.\n'})
    general = [s for s in scan(repo).sites if s.general]
    assert len(general) == 1 and general[0].how == 'can' and general[0].file == 'SKILL.md'
    assert general == scan(repo).for_effects(('delete',))           # in scope of every promise


def test_allowed_tools_bound_what_the_model_can_do(make_repo):
    repo = make_repo({'SKILL.md': '---\nname: look\nallowed-tools: Read, Grep, WebFetch\n---\nRead only.\n'})
    sites = scan(repo).sites
    assert not any(s.general for s in sites)
    assert sorted({s.effect for s in sites}) == ['read', 'send']
    shell = make_repo({'SKILL.md': '---\nname: run\nallowed-tools: Read, Bash(git:*)\n---\nRun things.\n'})
    assert any(s.general for s in scan(shell).sites)


def test_commands_an_instruction_file_tells_the_model_to_run(make_repo):
    repo = make_repo({'SKILL.md': '---\nname: clean\nallowed-tools: Read\n---\nThen run:\n\n```bash\nrm -rf build/\n'
                                  'curl -s https://example.com/ping\n```\n\nIn Python `x > 5` is not a command.\n\n'
                                  '```python\nif x > 5: pass\n```\n'})
    model = [(s.effect, s.line) for s in scan(repo).sites if s.how == 'told']
    assert model == [('delete', 8), ('send', 9)]


def test_a_library_the_rows_cannot_see_into_is_listed_at_its_import(make_repo):
    repo = make_repo({'store.py': 'import boto3\nfrom boto3.s3 import transfer\nfrom pydantic_ai import Agent\n\n'
                                  'def put(b, k, v):\n    boto3.client("s3").copy(k, b, v)\n'})
    surface = scan(repo)
    assert [(s.line, s.effect, s.also) for s in surface.sites] == [(1, 'send', ('write', 'delete')), (3, 'model', ())]
    assert surface.for_effects(('delete',)) == surface.sites[:1] and surface.for_effects(('log',)) == []


def test_tool_definitions_are_listed_and_a_shell_tool_is_general(make_repo):
    repo = make_repo({'server.py': 'from mcp import server\n\n@mcp.tool()\ndef read_note(id): ...\n\n'
                                   'TOOLS = [{"name": "run_command", "input_schema": {}}]\n'
                                   'run(cmd, shell=True)  # the word "shell", is not a tool\n'})
    surface = scan(repo)
    assert [t.line for t in surface.tools] == [3, 6]
    assert [(s.line, s.general, s.how) for s in surface.sites if s.general] == [(6, True, 'can')]


def test_enclosing_function():
    py = ['def outer():', '    for x in y:', '        if x:', '            send(x)']
    js = ['export async function upload(file) {', '  if (file) {', '    await fetch(url)', '  }', '}']
    arrow = ['const save = async (doc) => {', '  fs.writeFileSync(p, doc)', '}']
    assert enclosing(py, 4) == 'outer' and enclosing(js, 3) == 'upload' and enclosing(arrow, 2) == 'save'
    assert enclosing(['x = send(1)'], 1) == ''


def test_a_name_inside_a_string_is_not_a_caller(make_repo):
    repo = make_repo({'mail.py': 'import smtplib\n\ndef send_reply(text):\n    smtplib.SMTP("h").sendmail("a", "b", text)\n\n'
                                 'PROMPT = "then call send_reply with the text"\n\ndef a(t):\n    send_reply(t)\n\n'
                                 'def b(t):\n    send_reply(t)\n'})
    assert sorted(s.line for s in scan(repo).sites if s.effect == 'act') == [9, 12]


def test_ids_survive_edits_elsewhere_and_new_patterns(make_repo):
    before = {s.where(): s.id for s in scan(make_repo({'a.py': 'import os\n\ndef f(p):\n    os.remove(p)\n'})).sites}
    after = scan(make_repo({'a.py': '"""A docstring added above."""\nimport os\n\n\ndef g():\n    return 1\n\n\n'
                                    'def f(p):\n    os.remove(p)\n', 'b.py': 'import os\nos.remove("x")\n'}))
    moved = next(s for s in after.sites if s.file == 'a.py')
    assert moved.line == 10 and moved.id == before['a.py:4']        # the line moved; its id did not
    assert len({s.id for s in after.sites}) == len(after.sites)


def test_calls_through_a_service_client_are_places(make_repo):
    repo = make_repo({'cal.ts': 'export async function add(calendar, e) {\n  return calendar.events.insert({ requestBody: e })\n}\n'
                                'export async function del(calendar, id) {\n  await calendar.events.delete({ eventId: id })\n}\n',
                      'bot.py': 'async def tell(context, chat, text):\n    await context.bot.send_message(chat, text)\n\n'
                                'async def ok(update):\n    await update.message.reply_text("saved")\n',
                      'api.ts': "export const reply = { endpoint: { method: 'POST', path: '/emails/reply' } }\n"})
    surface = scan(repo)
    got = sorted((s.file, s.line, s.effect) for s in surface.sites)
    assert got == [('api.ts', 1, 'send'), ('bot.py', 2, 'act'), ('bot.py', 5, 'act'), ('cal.ts', 2, 'act'), ('cal.ts', 5, 'delete')]
    # a call known by its verb is a sure place; one known only by its shape is offered, not required
    assert {s.file: s.sure for s in surface.sites} == {'api.ts': True, 'bot.py': True, 'cal.ts': False}
    assert [s.file for s in surface.for_effects(('act', 'send'), sure_only=True)] == ['api.ts', 'bot.py', 'bot.py']


def test_a_mention_is_not_a_command_and_a_name_in_a_list_is_not_a_call(make_repo):
    repo = make_repo({'install.sh': '#!/bin/sh\ncommand -v curl >/dev/null || echo "please install curl"\ncurl -s https://example.com/x\n',
                      'notes.ts': '// truncate long prompts\nconst hint = "run npm install first";\nconst short = prompt.slice(0, 500)\n',
                      'tools.py': 'import os\n\ndef wipe(p):\n    os.remove(p)\n\nTOOLS = [\n    wipe,\n]\n\ndef a(p):\n    wipe(p)\n\n'
                                  'def b(p):\n    wipe(p)\n'})
    got = sorted((s.file, s.line, s.effect) for s in scan(repo).sites)
    assert got == [('install.sh', 3, 'send'), ('tools.py', 11, 'delete'), ('tools.py', 14, 'delete')]


def test_an_agent_the_project_launches_holds_its_tools_at_the_launch_line(make_repo):
    """A skill bundled for the project's own agent is not lent tools by an outside host: the launch line decides."""
    from shijinshi.repo import Repo
    skill = '---\nname: schedule\n---\n# Schedule\n\nRead and write schedules.json.\n'
    repo = make_repo({'bot/runner.py': 'cmd = ["qwen", "-p", prompt]\ncmd += ["--yolo"]\n',
                      'workspace/.qwen/skills/schedule/SKILL.md': skill})
    general = [(s.file, s.line) for s in scan(repo).sites if s.general]
    assert general == [('bot/runner.py', 2)]

    (repo.root / 'bot' / 'runner.py').unlink()                    # a skill on its own: the host lends it a shell
    general = [(s.file, s.label) for s in scan(Repo(repo.root)).sites if s.general]
    assert general == [('workspace/.qwen/skills/schedule/SKILL.md', 'host tools, not restricted by this file')]
