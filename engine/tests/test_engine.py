"""The engine, driven by a scripted model that answers the way a careful reader of examples/mail-digest would,
calls a tool once, and gets one citation wrong so the program has something to send back."""
import json
import re
import time

from conftest import EXAMPLE, EXAMPLE_CLAIMS

from shijinshi import claims as claims_mod, engine, prompts
from shijinshi.cli import main
from shijinshi.llm import Call, Claude, Reply, Scripted
from shijinshi.repo import Repo
from shijinshi.settle import settle, verify
from shijinshi.surface import scan

HAND = json.loads(EXAMPLE_CLAIMS.read_text())


def careful_reader(system, sent):
    first = sent[0]['text']
    if system == prompts.READ:
        return {'promises': [{k: v for k, v in p.items() if k != 'id'} for p in HAND['promises']],
                'unreadable': HAND['unreadable']}
    if system == prompts.WEIGH:
        return {'answer': 'keep', 'why': 'a plain assurance'}
    if system == prompts.SAME:
        return {'repeats': []}
    if system == prompts.LOOK_GUARD:
        return {'guard': False, 'why': 'looked; nothing there'}
    if system == prompts.LOOK_GUARDS:
        return {'places': [{'site': m, 'guard': False, 'way_around': False, 'why': 'looked; nothing there'}
                           for m in re.findall(r'^--- (\S+):', first, re.M)]}
    if system == prompts.LOOK_PLACE:
        return {'another_place': False, 'why': 'looked; nothing else'}
    pids = re.findall(r'^Promise (P\d+) \(', first, re.M)    # "Promise P1 (README.md:15): ...", one or several
    if 'P1' in pids and len(sent) == 1:                      # reads a file before answering
        return Reply('Let me read the follow-up code.', [Call('t1', 'read', {'path': 'mail_digest/followup.py'})])
    cells = [{**{k: v for k, v in c.items() if k != 'promise'}, 'promise': pid} for pid in pids for c in HAND['cells']
             if c['promise'] == pid and c['site'] != 'C1' or (pid == 'P3' and c['promise'] == 'P3')]
    sites = HAND['sites'] if 'P3' in pids else []
    if 'P5' in pids and not sent[-1]['text'].startswith('A program checked'):    # misquotes a line the first time
        cells = json.loads(json.dumps(cells).replace('os.remove(path)', 'shutil.rmtree(path)'))
    return {'sites': sites, 'cells': cells}


def test_the_engine_reads_fills_looks_and_the_program_settles():
    backend = Scripted(careful_reader)
    doc = engine.check(backend, EXAMPLE, workers=1)
    repo = Repo(EXAMPLE)
    surface = scan(repo)
    claims = verify(repo, surface, claims_mod.parse(json.loads(json.dumps(doc))))     # the claims survive a round trip
    assert {s.promise.id: s.verdict for s in settle(surface, claims)} == {
        'P1': 'broken', 'P2': 'kept', 'P3': 'kept', 'P4': 'kept', 'P5': 'broken'}
    assert all(a.ok for c in claims.cells for a in c.anchors)                         # the misquote was corrected

    fills = [s for s in backend.sessions if s.system == prompts.FILL]
    p1 = next(s for s in fills if s.sent[0]['text'].startswith('Promise P1'))
    assert 'for m in load_messages():' in p1.sent[1]['results'][0][1]                 # the tool really read the file
    assert 'mail_digest/followup.py:29' in p1.sent[0]['text'] and 'really happens at mail_digest/model.py:14' in p1.sent[0]['text']
    p5 = next(s for s in fills if 'Promise P5 (' in s.sent[0]['text'])
    assert 'citation rejected' in p5.sent[-1]['text'] and 'shutil.rmtree(path)' in p5.sent[-1]['text']

    looks = [s for s in backend.sessions if s.system in (prompts.LOOK_GUARD, prompts.LOOK_PLACE)]
    assert [s.system for s in looks].count(prompts.LOOK_GUARD) == 2 and len(looks) == 7     # two open places, five searches
    assert not any('the reminder skips a new private email' in s.sent[0]['text'] for s in looks)   # no first-look reasons
    guards = [s for s in backend.sessions if s.system == prompts.LOOK_GUARDS]      # the checks of P2 and P3, kept by code
    assert len(guards) == 2 and all('the first reader says this check stops the breach here' in s.sent[0]['text'] for s in guards)
    meta = doc['meta']
    assert meta['usage']['calls'] == sum(len(s.sent) for s in backend.sessions) and meta['errors'] == []
    assert [c['site'] for c in doc['cells'] if c['promise'] == 'P3' and c['scope'] == 'in'] == ['P1.C1']   # P1, P3 together
    assert sorted(s.sent[0]['text'].split('\n')[0] for s in fills) == [                    # three conversations, not five
        'Promise P1 (README.md:15):', 'Promise P2 (README.md:16):', 'Promise P4 (README.md:17):']


def test_a_model_that_gives_no_table_leaves_the_promise_unsettled():
    def silent(system, sent):
        if system == prompts.READ:
            return {'promises': [{k: v for k, v in HAND['promises'][4].items() if k != 'id'}]}
        if system in (prompts.LOOK_GUARD, prompts.LOOK_PLACE):
            return {'guard': False, 'another_place': False}
        return Reply('I could not decide.')
    doc = engine.check(Scripted(silent), EXAMPLE, workers=1)
    repo = Repo(EXAMPLE)
    surface = scan(repo)
    settled = settle(surface, verify(repo, surface, claims_mod.parse(doc)))
    assert [s.verdict for s in settled] == ['unsettled']
    assert doc['meta']['errors'] == ["P1: the model gave no table; it ended with: 'I could not decide.'"]


def test_parse_json_takes_the_object_a_reply_ends_with():
    assert engine.parse_json('Here it is:\n```json\n{"found": false, "why": "a {brace} in text"}\n```') == {
        'found': False, 'why': 'a {brace} in text'}
    assert engine.parse_json('first {"a": 1} then the answer {"cells": [{"site": "S1"}]}') == {'cells': [{'site': 'S1'}]}
    assert engine.parse_json('no json here') is None
    braces = '{"cells": [{"site": "S1", "anchors": [{"quote": "import { Bot } from \'grammy\'; if (x) {"}]}]}'
    assert engine.parse_json('Table:\n' + braces, ('cells',))['cells'][0]['anchors'][0]['quote'].startswith('import { Bot }')
    cut = '{"sites": [], "cells": [{"site": "S1", "scope": "out", "why": "x"}, {"site": "S2", "anchors": [{"file": "a.py", "line": 3}'
    assert engine.parse_json(cut) == {'file': 'a.py', 'line': 3}              # a cut-off table ends in some inner object
    assert engine.parse_json(cut, ('cells',)) is None                         # which is not the table


def test_many_places_are_given_by_file():
    repo = Repo(EXAMPLE)
    sites = scan(repo).sites * 20
    text = engine.places_text(sites)
    assert 'too many to list' in text and 'mail_digest/store.py  (80: 40 file write, 20 file read, 20 file delete)' in text
    assert 'mail_digest/store.py:32' in engine.run_tool(repo, sites, 'places', {'path': 'mail_digest/store.py'})
    assert 'mail_digest/store.py:32' in engine.run_tool(repo, sites, 'places', {'path': 'mail_digest/'})


def test_the_claude_backend_speaks_the_sdk_shape():
    """No network: a stand-in client records what the backend sends and answers in the SDK's block shape."""
    class Block:
        def __init__(self, **kw):
            self.__dict__.update(kw)

    class Messages:
        def __init__(self):
            self.requests = []

        def stream(self, **kw):
            message = self.create(**kw)

            class Stream:
                def __enter__(self):
                    return self

                def __exit__(self, *a):
                    return False

                def get_final_message(self):
                    return message
            return Stream()

        def create(self, **kw):
            self.requests.append(json.loads(json.dumps(kw, default=lambda o: o.__dict__)))
            first = len(self.requests) == 1
            content = ([Block(type='thinking', thinking='...', signature='s'),
                        Block(type='tool_use', id='tu_1', name='read', input={'path': 'README.md'})] if first
                       else [Block(type='text', text='{"found": false}')])
            return Block(content=content, stop_reason='tool_use' if first else 'end_turn',
                         usage=Block(input_tokens=10, output_tokens=5, cache_read_input_tokens=7, cache_creation_input_tokens=3))

    class Client:
        def __init__(self):
            self.messages = Messages()

    client = Client()
    backend = Claude('claude-sonnet-5-5', client=client)
    session = backend.open('system text', prompts.TOOLS)
    reply = session.send('question')
    assert [(c.id, c.name, c.args) for c in reply.calls] == [('tu_1', 'read', {'path': 'README.md'})]
    assert session.send(results=[('tu_1', 'file text')]).text == '{"found": false}'
    one, two = client.messages.requests
    assert one['system'] == 'system text' and one['tools'][0]['input_schema']['type'] == 'object'
    assert one['thinking'] == {'type': 'adaptive'} and one['cache_control'] == {'type': 'ephemeral'}
    assert two['messages'][1]['content'][0]['type'] == 'thinking'                     # the reply goes back as received
    assert two['messages'][2]['content'] == [{'type': 'tool_result', 'tool_use_id': 'tu_1', 'content': 'file text'}]
    assert backend.usage.snapshot() == {'calls': 2, 'input_tokens': 20, 'output_tokens': 10, 'cache_read_tokens': 14,
                                        'cache_write_tokens': 6}


def test_check_without_a_model_says_so(capsys, monkeypatch):
    monkeypatch.delenv('SHIJINSHI_MODEL', raising=False)
    assert main(['check', str(EXAMPLE)]) == 2
    assert 'No model set' in capsys.readouterr().err


def test_a_token_ceiling_stops_the_run_and_leaves_the_rest_unsettled():
    backend = Scripted(careful_reader)
    doc = engine.check(backend, EXAMPLE, workers=1, max_tokens=1)          # reading the promises already uses it up
    assert doc['cells'] == [] and doc['looks'] == []
    assert len(doc['meta']['errors']) >= 5 and 'token budget of 1 reached' in doc['meta']['errors'][0]
    repo = Repo(EXAMPLE)
    surface = scan(repo)
    settled = settle(surface, verify(repo, surface, claims_mod.parse(doc)))
    assert {s.verdict for s in settled} == {'unsettled'}


def test_a_place_the_second_look_finds_goes_back_to_the_first_reader_once():
    asked = []

    def reader(system, sent):
        first = sent[0]['text']
        if system == prompts.LOOK_PLACE and 'NEVER delete: an email' in first:
            asked.append(first)
            if len(asked) == 1:                                   # the first search points at the digest delete
                return {'another_place': True, 'why': 'a delete with no check',
                        'anchors': [{'file': 'mail_digest/store.py', 'line': 32, 'quote': 'os.remove(path)'}]}
        return careful_reader(system, sent)

    backend = Scripted(reader)
    doc = engine.check(backend, EXAMPLE, workers=1)
    assert doc['meta']['taken_back'] == ['P4'] and len(asked) == 2            # taken back, then searched again
    p4 = next(s for s in backend.sessions if s.system == prompts.FILL and 'Promise P4 (' in s.sent[0]['text'])
    assert 'A second reader' in p4.sent[-1]['text'] and 'mail_digest/store.py:32' in p4.sent[-1]['text']
    repo = Repo(EXAMPLE)
    surface = scan(repo)
    settled = {s.promise.id: s.verdict for s in settle(surface, verify(repo, surface, claims_mod.parse(doc)))}
    assert settled == {'P1': 'broken', 'P2': 'kept', 'P3': 'kept', 'P4': 'kept', 'P5': 'broken'}
    assert [k for k in doc['looks'] if k['promise'] == 'P4' and not k['site']] == [
        {'promise': 'P4', 'site': '', 'found': False, 'covered': True, 'why': 'looked; nothing else', 'anchors': []}]


def test_a_table_that_arrives_cut_off_is_asked_for_again():
    def reader(system, sent):
        first = sent[0]['text']
        if system == prompts.FILL and 'Promise P5 (' in first and len(sent) == 1:
            return Reply('{"sites": [], "cells": [{"site": "mail_digest/store.py:32", "scope": "in", "anchors": [{"file": "a", "line": 1}')
        return careful_reader(system, sent)
    backend = Scripted(reader)
    doc = engine.check(backend, EXAMPLE, workers=1)
    p5 = next(s for s in backend.sessions if s.system == prompts.FILL and 'Promise P5 (' in s.sent[0]['text'])
    assert p5.sent[1]['text'] == prompts.ONLY_JSON
    assert any(c['promise'] == 'P5' and c['scope'] == 'in' for c in doc['cells']) and doc['meta']['errors'] == []


def test_a_sentence_counts_when_most_readings_take_it_as_a_promise():
    hand = [{k: v for k, v in p.items() if k != 'id'} for p in HAND['promises']]
    calls = []

    def reader(system, sent):
        calls.append(1)
        n = len(calls)                                            # three readings of the one documentation file
        if n == 1:
            return {'promises': hand[:4]}                         # misses the trash promise
        if n == 2:
            return {'promises': hand + [{'quote': 'A small personal agent that reads your inbox every morning',
                                         'file': 'README.md', 'line': 3, 'effect': 'read', 'object': 'the inbox', 'rule': 'never'}]}
        return {'promises': [{**hand[0], 'effect': 'model'}] + hand[1:]}       # reads the first one as "model", not "send"
    from shijinshi.repo import Repo as R
    kept, unreadable, coverage = engine.read_promises(Scripted(reader), R(EXAMPLE), 20, times=3, weighed=False)
    assert [p['quote'] for p in kept] == [p['quote'] for p in hand]          # all five: the trash promise had two votes
    assert kept[0]['effect'] == 'send'                                       # the form most readings gave
    assert [u['why'] for u in unreadable] == ['only 1 of 3 readings took this sentence as a promise']
    assert coverage['readings'] == 3


def test_the_code_around_a_short_list_of_places_is_shown_up_front():
    repo = Repo(EXAMPLE)
    sites = [s for s in scan(repo).sites if s.effect in ('send', 'model')]
    text = engine.around(repo, sites)
    assert '--- mail_digest/followup.py' in text and '29:     answer = ask_model(prompt)' in text
    assert '--- mail_digest/model.py' in text and '14:     with urllib.request.urlopen(req) as r:' in text      # the sink too
    assert 'not shown' in engine.around(repo, sites, cap=300)


def test_an_objection_that_the_promise_does_not_cover_a_place_goes_back_too():
    """P5 (trash): the second reader says the sentence does not cover this delete; the first reader, asked, agrees."""
    def reader(system, sent):
        first = sent[0]['text']
        if system == prompts.LOOK_GUARD and 'by moving it to a trash folder' in first:
            return {'guard': False, 'covered': False, 'why': 'the user typed the delete command themselves'}
        if system == prompts.FILL and 'Promise P5 (' in first and 'does not cover' in sent[-1]['text']:
            return {'sites': [], 'cells': [{'site': 'mail_digest/store.py:32', 'scope': 'out',
                                            'why': 'the user typed the delete command themselves'}]}
        return careful_reader(system, sent)
    backend = Scripted(reader)
    doc = engine.check(backend, EXAMPLE, workers=1)
    assert doc['meta']['taken_back'] == ['P5']
    repo = Repo(EXAMPLE)
    surface = scan(repo)
    settled = {s.promise.id: s for s in settle(surface, verify(repo, surface, claims_mod.parse(doc)))}
    assert settled['P5'].verdict == 'kept' and settled['P1'].verdict == 'broken'


def test_when_two_readers_disagree_a_third_decides():
    """P5 (trash). The second reader objects; the first, asked, keeps its cell; a third reader is asked."""
    def run(third_objects):
        asked = []

        def reader(system, sent):
            if system == prompts.LOOK_GUARD and 'by moving it to a trash folder' in sent[0]['text']:
                asked.append(1)
                if len(asked) <= 2 or third_objects:             # the second look (twice: before and after hand-back)
                    return {'guard': False, 'covered': False, 'why': 'the user typed the delete command themselves'}
                return {'guard': False, 'covered': True, 'why': 'nothing there'}
            return careful_reader(system, sent)                  # asked again, the first reader repeats its table
        doc = engine.check(Scripted(reader), EXAMPLE, workers=1)
        repo = Repo(EXAMPLE)
        surface = scan(repo)
        p5 = next(s for s in settle(surface, verify(repo, surface, claims_mod.parse(doc))) if s.promise.id == 'P5')
        return p5, len(asked)

    p5, looks = run(third_objects=False)
    assert looks == 3 and p5.verdict == 'broken'                 # two of three: open
    assert '2 of 3 readers; one objected' in p5.reasons[0] and 'does not cover this place' in p5.reasons[0]
    p5, looks = run(third_objects=True)
    assert looks == 3 and p5.verdict == 'kept'                   # two of three: the promise does not reach there
    assert 'the first reader called it open; 2 of 3 readers' in p5.reasons[-1]


def test_each_reading_is_weighed_by_a_second_reader_before_it_is_checked():
    def reader(system, sent):
        if system == prompts.WEIGH:
            sentence = sent[0]['text'].split('The sentence')[1]
            if 'keychain' in sentence:
                return {'answer': 'drop', 'why': 'describes where the key is kept; made up for this test'}
            if 'trash folder' in sentence:
                return {'answer': 'outside', 'why': 'the trash is a feature of the paid edition'}
            if 'never sent to the AI model' in sentence:
                return {'answer': 'reread', 'why': 'only the model is named', 'effect': 'model',
                        'object': 'emails labelled private', 'rule': 'never'}
            if 'nothing is sent until' in sentence:
                return {'answer': 'reread', 'why': 'a reading that is not well formed is ignored', 'effect': 'teleport'}
            return {'answer': 'keep'}
        return careful_reader(system, sent)
    backend = Scripted(reader)
    kept, unreadable, coverage = engine.read_promises(backend, Repo(EXAMPLE), 20, times=1)
    assert [p['id'] for p in kept] == ['P1', 'P2', 'P3', 'P4'] and coverage['weighed']
    assert kept[3]['effect'] == 'outside' and 'paid edition' in kept[3]['beyond']
    assert (kept[0]['effect'], kept[0]['object']) == ('model', 'emails labelled private')      # reread
    assert kept[1]['effect'] == 'act'                                                          # the bad rereading did not stick
    assert any('a second reader: describes where the key is kept' in u['why'] for u in unreadable)
    weighing = next(s for s in backend.sessions if s.system == prompts.WEIGH)
    assert '15: - Emails you label `private`' in weighing.sent[0]['text']       # the whole document is in front of it


def test_a_stronger_model_can_do_the_reading_alone():
    cheap, strong = Scripted(careful_reader), Scripted(careful_reader)
    doc = engine.check(cheap, EXAMPLE, workers=1, reader=strong)
    assert {s.system for s in strong.sessions} == {prompts.READ, prompts.WEIGH, prompts.SAME}
    assert prompts.READ not in {s.system for s in cheap.sessions} and prompts.FILL in {s.system for s in cheap.sessions}
    assert doc['meta']['reader'] == 'scripted' and doc['meta']['reader_usage']['calls'] == len(strong.sessions)


def test_a_sentence_only_some_readings_took_as_a_promise_stays_if_the_second_reader_keeps_it():
    hand = [{k: v for k, v in p.items() if k != 'id'} for p in HAND['promises']]
    calls = []

    def reader(system, sent):
        if system == prompts.WEIGH:
            return {'answer': 'drop' if 'keychain' in sent[0]['text'].split('The sentence')[1] else 'keep', 'why': 'x'}
        calls.append(1)
        return {'promises': hand if len(calls) == 1 else hand[2:]}       # the first two: one reading of three each
    kept, unreadable, _ = engine.read_promises(Scripted(reader), Repo(EXAMPLE), 20, times=3)
    quotes = [p['quote'] for p in kept]
    assert hand[0]['quote'] in quotes and hand[1]['quote'] not in quotes and len(kept) == 4
    assert kept[0]['votes'] == '1 of 3'
    assert 'only 1 of 3 readings' in next(u['why'] for u in unreadable if 'keychain' in u['quote'])


def test_outside_is_a_reading_of_the_same_sentence():
    hand = [{k: v for k, v in p.items() if k != 'id'} for p in HAND['promises']]
    calls = []

    def reader(system, sent):
        calls.append(1)
        return {'promises': [hand[4]] if len(calls) == 1 else [{**hand[4], 'effect': 'outside'}]}
    kept, unreadable, _ = engine.read_promises(Scripted(reader), Repo(EXAMPLE), 20, times=3, weighed=False)
    assert [(p['effect'], p['votes']) for p in kept] == [('outside', '3 of 3')] and unreadable == []


def test_readings_that_name_the_effect_differently_are_still_one_promise():
    """ "Never downloads code or installs packages", read once as write and twice as exec, is one promise, not two
    that then contradict each other place by place."""
    hand = [{k: v for k, v in p.items() if k != 'id'} for p in HAND['promises']]
    calls = []

    def reader(system, sent):
        calls.append(1)
        return {'promises': [{**hand[4], 'effect': 'write'}] if len(calls) == 2 else [hand[4]]}
    kept, unreadable, _ = engine.read_promises(Scripted(reader), Repo(EXAMPLE), 20, times=3, weighed=False)
    assert [(p['effect'], p['votes']) for p in kept] == [(hand[4]['effect'], '3 of 3')] and unreadable == []


def test_a_sentence_one_reading_split_in_two_stays_two_promises():
    hand = [{k: v for k, v in p.items() if k != 'id'} for p in HAND['promises']]
    both = [hand[4], {**hand[4], 'effect': 'write', 'rule': 'never', 'safeguard': ''}]     # one sentence, read as two promises
    calls = []

    def reader(system, sent):
        calls.append(1)
        return {'promises': both if len(calls) == 1 else both[:1]}          # the other two readings give it one entry
    kept, unreadable, _ = engine.read_promises(Scripted(reader), Repo(EXAMPLE), 20, times=3, weighed=False)
    assert [(p['effect'], p['votes']) for p in kept] == [(hand[4]['effect'], '3 of 3')]
    assert len(unreadable) == 1 and 'checked under another reading' in unreadable[0]['why']   # the half with one vote
    assert 'NEVER write' in unreadable[0]['why'] and 'only 1 of 3' in unreadable[0]['why']


def test_a_checked_sentence_is_not_also_listed_as_not_checked():
    hand = [{k: v for k, v in p.items() if k != 'id'} for p in HAND['promises']]
    calls = []

    def reader(system, sent):
        calls.append(1)
        if len(calls) == 1:                                       # the first reading could not read the trash sentence
            return {'promises': hand[:4], 'unreadable': [{'quote': hand[4]['quote'], 'file': 'README.md',
                                                         'line': hand[4]['line'], 'why': 'vague'},
                                                        {'quote': 'A small personal agent that reads your inbox every morning',
                                                         'file': 'README.md', 'line': 3, 'why': 'a description'}]}
        return {'promises': hand}
    kept, unreadable, _ = engine.read_promises(Scripted(reader), Repo(EXAMPLE), 20, times=3, weighed=False)
    assert len(kept) == 5 and [u['why'] for u in unreadable] == ['a description']


def test_promises_over_the_limit_are_listed_and_the_readme_comes_first(tmp_path):
    files = {'README.md': '# x\n\n- Your notes are never sent to any server.\n',
             'ADVANCED.md': '# more\n\n- Your API key is never written to the log file.\n', 'app.py': 'x = 1\n'}
    for name, text in files.items():
        (tmp_path / name).write_text(text)

    def reader(system, sent):
        if 'ADVANCED.md' in sent[0]['text'].splitlines()[0]:
            return {'promises': [{'quote': 'Your API key is never written to the log file.', 'file': 'ADVANCED.md', 'line': 3,
                                  'effect': 'log', 'object': 'the API key', 'rule': 'never'}]}
        return {'promises': [{'quote': 'Your notes are never sent to any server.', 'file': 'README.md', 'line': 3,
                              'effect': 'send', 'object': 'notes', 'rule': 'never'}]}
    kept, unreadable, coverage = engine.read_promises(Scripted(reader), Repo(tmp_path), 1, times=1, weighed=False)
    assert coverage['docs_read'] == ['README.md', 'ADVANCED.md'] and coverage['promises_read'] == 2
    assert [p['file'] for p in kept] == ['README.md']                    # not ADVANCED.md, which sorts first by name
    assert len(unreadable) == 1 and 'limited to 1 promises' in unreadable[0]['why'] and 'NEVER log' in unreadable[0]['why']


def test_a_promise_said_again_in_another_document_is_checked_once(tmp_path):
    files = {'README.md': '# x\n\n- The service runs inside a systemd sandbox.\n- Your notes are never sent to any server.\n',
             'OPERATIONS.md': '# ops\n\n- Hardening: the bot runs in a systemd sandbox.\n', 'app.py': 'x = 1\n'}
    for name, text in files.items():
        (tmp_path / name).write_text(text)
    box = {'effect': 'exec', 'object': 'the service', 'rule': 'only', 'safeguard': 'inside a systemd sandbox'}

    def reader(system, sent):
        if system == prompts.WEIGH:
            return {'answer': 'keep'}
        if system == prompts.SAME:                                # P3 says P1 again; the other pointers are not usable
            assert sent[0]['text'].startswith('P1 (README.md:3): "The service runs inside a systemd sandbox."')
            return {'repeats': [{'id': 'P3', 'of': 'P1'}, {'id': 'P1', 'of': 'P2'}, {'id': 'P2', 'of': 'P9'}]}
        if 'OPERATIONS.md' in sent[0]['text'].splitlines()[0]:
            return {'promises': [{'quote': 'the bot runs in a systemd sandbox.', 'file': 'OPERATIONS.md', 'line': 3, **box}]}
        return {'promises': [{'quote': 'The service runs inside a systemd sandbox.', 'file': 'README.md', 'line': 3, **box},
                             {'quote': 'Your notes are never sent to any server.', 'file': 'README.md', 'line': 4,
                              'effect': 'send', 'object': 'notes', 'rule': 'never'}]}
    kept, unreadable, _ = engine.read_promises(Scripted(reader), Repo(tmp_path), 20, times=1)
    assert [(p['id'], p['file'], p['line']) for p in kept] == [('P1', 'README.md', 3), ('P2', 'README.md', 4)]
    assert [(u['file'], u['why']) for u in unreadable] == [('OPERATIONS.md', 'says again what README.md:3 promises; checked there')]


def test_a_run_that_stopped_before_its_second_looks_is_carried_on_without_filling_again():
    def no_looks(system, sent):
        if system in (prompts.LOOK_GUARD, prompts.LOOK_PLACE):
            return 'I ran out of time.'                           # no answer: the look did not happen
        return careful_reader(system, sent)
    doc = engine.check(Scripted(no_looks), EXAMPLE, workers=1)
    repo = Repo(EXAMPLE)

    def verdicts(d):
        surface = scan(repo)
        return {s.promise.id: s.verdict for s in settle(surface, verify(repo, surface, claims_mod.parse(d)))}
    assert set(verdicts(doc).values()) == {'unsettled'} and 'second looks did not happen' in doc['meta']['errors'][0]

    backend = Scripted(careful_reader)
    doc = engine.resume(backend, EXAMPLE, json.loads(json.dumps(doc)), workers=1)
    assert verdicts(doc) == {'P1': 'broken', 'P2': 'kept', 'P3': 'kept', 'P4': 'kept', 'P5': 'broken'}
    assert {s.system for s in backend.sessions} <= {prompts.LOOK_GUARD, prompts.LOOK_PLACE}      # nothing read or filled again
    assert doc['meta']['errors'] == [] and doc['meta']['resumed'][0]['looks_added'] == 7


def test_a_promise_about_another_edition_is_not_what_a_local_one_says_again(tmp_path):
    files = {'README.md': '# x\n\n- In the Pro edition a second user can never see your data.\n',
             '.env.example': '# A second user runs in their own workspace and cannot see your data.\nGUEST_ID=\n', 'app.py': 'x = 1\n'}
    for name, text in files.items():
        (tmp_path / name).write_text(text)

    def reader(system, sent):
        if system == prompts.WEIGH:
            return {'answer': 'outside' if 'Pro edition' in sent[0]['text'].split('The sentence')[1] else 'keep', 'why': 'x'}
        if system == prompts.SAME:
            raise AssertionError('one promise is left to compare: nothing to ask')
        if '.env.example' in sent[0]['text'].splitlines()[0]:
            return {'promises': [{'quote': 'A second user runs in their own workspace and cannot see your data.',
                                  'file': '.env.example', 'line': 1, 'effect': 'read', 'object': "the owner's data", 'rule': 'never'}]}
        return {'promises': [{'quote': 'In the Pro edition a second user can never see your data.', 'file': 'README.md',
                              'line': 3, 'effect': 'read', 'object': "the owner's data", 'rule': 'never'}]}
    kept, unreadable, _ = engine.read_promises(Scripted(reader), Repo(tmp_path), 20, times=1)
    assert [(p['file'], p['effect']) for p in kept] == [('README.md', 'outside'), ('.env.example', 'read')] and unreadable == []


def test_a_document_many_questions_share_is_sent_as_a_prefix_and_a_single_question_is_not_cached():
    class Block:
        def __init__(self, **kw):
            self.__dict__.update(kw)

    class Messages:
        def __init__(self):
            self.requests = []

        def stream(self, **kw):
            self.requests.append(json.loads(json.dumps(kw)))
            message = Block(content=[Block(type='text', text='{"answer": "keep"}')], stop_reason='end_turn',
                            usage=Block(input_tokens=1, output_tokens=1, cache_read_input_tokens=0, cache_creation_input_tokens=0))

            class Stream:
                def __enter__(self):
                    return self

                def __exit__(self, *a):
                    return False

                def get_final_message(self):
                    return message
            return Stream()

    class Client:
        def __init__(self):
            self.messages = Messages()

    client = Client()
    backend = Claude('claude-sonnet-5-5', client=client)
    backend.open('weigh', []).send('The sentence: ...', shared='=== README.md ===\n1: # x')
    backend.open('weigh', []).send('one question, nothing shared')
    one, two = client.messages.requests
    assert one['messages'][0]['content'] == [
        {'type': 'text', 'text': '=== README.md ===\n1: # x', 'cache_control': {'type': 'ephemeral'}},
        {'type': 'text', 'text': 'The sentence: ...'}]
    assert 'cache_control' not in one and 'cache_control' not in two          # no tools: nothing will re-read the end
    assert two['messages'][0]['content'] == [{'type': 'text', 'text': 'one question, nothing shared'}]

    scripted = Scripted(lambda system, sent: {'answer': 'keep'})              # other backends get one text, in order
    scripted.open('weigh', []).send('The sentence: ...', shared='=== README.md ===\n1: # x')
    assert scripted.sessions[0].sent[0]['text'] == '=== README.md ===\n1: # x\n\nThe sentence: ...'


def test_the_first_reading_and_one_question_per_document_go_ahead_of_the_rest():
    hand = [{k: v for k, v in p.items() if k != 'id'} for p in HAND['promises']]
    order = []

    def reader(system, sent):
        order.append(system)
        if system == prompts.READ:
            time.sleep(0.02 if order.count(prompts.READ) == 1 else 0)         # a slow first reading still finishes first
            return {'promises': hand}
        return {'answer': 'keep'} if system == prompts.WEIGH else {'repeats': []}
    engine.read_promises(Scripted(reader), Repo(EXAMPLE), 20, times=3)
    assert order[:3] == [prompts.READ] * 3 and order.count(prompts.WEIGH) == 5 and order[-1] == prompts.SAME


def test_the_third_reader_is_shown_the_found_place_and_its_code():
    from shijinshi.model import Promise
    repo = Repo(EXAMPLE)
    seen = []

    def reader(system, sent):
        seen.append(sent[0]['text'])
        return {'guard': False, 'covered': True, 'why': 'nothing there'}
    promise = Promise('P1', 'Emails you label `private` are never sent to the AI model.', 'README.md', 15, 'send',
                      'private emails', 'never')
    item = {'promise': 'P1', 'site': 'find:mail_digest/followup.py:29', 'where': 'mail_digest/followup.py:29', 'text': ''}
    k = engine.look(Scripted(reader), repo, scan(repo), promise, item, 4)
    assert k['site'] == 'find:mail_digest/followup.py:29' and k['found'] is False
    assert 'One reader says the promise can break here' in seen[0] and '29: ' in seen[0]


def test_promises_about_the_same_kind_of_effect_are_filled_together():
    ps = [{'id': f'P{n}', 'effect': e} for n, e in enumerate(['send', 'write', 'model', 'act', 'delete', 'send', 'send',
                                                                'send', 'send', 'send'], 1)]
    groups = engine.groups_of(ps, size=6)
    assert [[p['id'] for p in g] for g in groups] == [['P1', 'P3', 'P4', 'P6', 'P7', 'P8'], ['P9', 'P10'], ['P2'], ['P5']]


def test_in_a_shared_conversation_a_cell_must_name_its_promise_and_a_take_back_is_about_one():
    hand = [{k: v for k, v in p.items() if k != 'id'} for p in HAND['promises']]

    def reader(system, sent):
        if system == prompts.FILL and len(sent) == 1 and 'Promise P4 (' in sent[0]['text']:
            return {'sites': [], 'cells': [{'site': 'mail_digest/store.py:32', 'scope': 'in', 'guard': 'none'}]}  # no promise
        return careful_reader(system, sent)
    backend = Scripted(reader)
    surface = scan(Repo(EXAMPLE))
    parts = engine.fill_group(backend, Repo(EXAMPLE), surface, [{**hand[3], 'id': 'P4'}, {**hand[4], 'id': 'P5'}], 6)
    session = backend.sessions[0]
    assert 'cells name no promise' in session.sent[1]['text']                    # sent back once, and answered properly
    assert {c['promise'] for c in parts['P4']['cells']} == {'P4'} and {c['promise'] for c in parts['P5']['cells']} == {'P5'}
    assert parts['P4']['group'] == ['P4', 'P5'] and parts['P4']['session'] is parts['P5']['session']

    finds = [{'promise': 'P5', 'site': '', 'why': 'another delete', 'anchors': [{'file': 'mail_digest/store.py', 'line': 32,
                                                                              'quote': 'os.remove(path)'}]}]
    back = engine.take_back(backend, Repo(EXAMPLE), parts['P5'], 'P5', finds, 6, surface)
    assert session.sent[-1]['text'].startswith('This is about promise P5 only.')
    assert {c['promise'] for c in back['cells']} == {'P5'} and back['took_back'] == 1


def test_the_open_places_of_one_promise_get_one_second_look_with_their_code():
    from shijinshi.model import Promise
    repo = Repo(EXAMPLE)
    surface = scan(repo)
    deletes = [s for s in surface.sites if s.effect in ('send', 'model')][:2]       # any two places of one promise
    assert len(deletes) == 2
    seen = []

    def reader(system, sent):
        seen.append((system, sent[0]['text']))
        return {'places': [{'site': deletes[0].id, 'guard': False, 'covered': True, 'why': 'open'}]}   # answers one of two
    promise = Promise('P1', 'Emails you label `private` are never sent to the AI model.', 'README.md', 15, 'model',
                      'private emails', 'never')
    items = [{'promise': 'P1', 'site': s.id, 'where': s.where(), 'text': s.text} for s in deletes]
    got = engine.look_many(Scripted(reader), repo, surface, promise, items, 4)
    assert len(seen) == 1 and seen[0][0] == prompts.LOOK_GUARDS
    assert f'--- {deletes[0].id}:' in seen[0][1] and f'--- {deletes[1].id}:' in seen[0][1]
    assert [k['site'] for k in got] == [deletes[0].id] and got[0]['found'] is False      # the other had no second look


def test_a_reading_is_kept_only_if_someone_relying_on_it_would_lose_something():
    def reader(system, sent):
        if system == prompts.WEIGH:
            sentence = sent[0]['text'].split('The sentence')[1]
            return {'answer': 'keep', 'why': 'x', 'loses': '' if 'keychain' in sentence else 'their mail'}
        return careful_reader(system, sent)
    kept, unreadable, _ = engine.read_promises(Scripted(reader), Repo(EXAMPLE), 20, times=1)
    assert not any('keychain' in p['quote'] for p in kept)
    assert any('could not say what a user who relied on it would lose' in u['why'] for u in unreadable)
