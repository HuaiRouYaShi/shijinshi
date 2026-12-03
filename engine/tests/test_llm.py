"""The OpenAI-compatible backend: what it sends, what it learns from a refusal, what it counts."""
import pytest

from shijinshi.llm import OpenAICompatible

TOOLS = [{'name': 'run_command', 'description': 'run', 'parameters': {'type': 'object', 'properties': {}}}]


def answer(text='ok', calls=(), usage=None, finish='stop'):
    message = {'content': text, **({'tool_calls': list(calls)} if calls else {})}
    return {'choices': [{'message': message, 'finish_reason': finish}],
            'usage': usage or {'prompt_tokens': 100, 'completion_tokens': 7, 'prompt_tokens_details': {'cached_tokens': 60}}}


def test_a_model_that_wants_another_request_shape_is_asked_again_that_way_and_remembered(monkeypatch):
    b, bodies = OpenAICompatible('reasoner', 'http://localhost:1/v1', temperature=0.7), []

    def post(body, retries=3):
        bodies.append({**body, 'messages': list(body['messages'])})      # as sent: the conversation grows afterwards
        if 'max_tokens' in body:
            raise RuntimeError("model API error 400: Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead.")
        if 'temperature' in body:
            raise RuntimeError("model API error 400: 'temperature' does not support 0.7 with this model.")
        return answer(calls=[{'id': 'c1', 'function': {'name': 'run_command', 'arguments': '{"command": "ls"}'}}])
    monkeypatch.setattr(b, 'post', post)
    session = b.open('system', TOOLS)
    reply = session.send('go')
    assert len(bodies) == 3 and 'max_completion_tokens' in bodies[2] and 'temperature' not in bodies[2]
    assert reply.calls[0].args == {'command': 'ls'} and reply.stop == 'stop'
    session.send(results=[('c1', 'a.txt')], text='Please stop.', final=True)
    assert len(bodies) == 4 and bodies[3]['tool_choice'] == 'none' and bodies[3]['messages'][-2]['role'] == 'tool'
    # cached input is counted once, as cached: 2 calls x (40 fresh + 60 cached + 7 out)
    assert session.usage.snapshot() == b.usage.snapshot() == {'calls': 2, 'input_tokens': 80, 'output_tokens': 14,
                                                              'cache_read_tokens': 120, 'cache_write_tokens': 0}


def test_any_other_refusal_is_final(monkeypatch):
    b = OpenAICompatible('m', 'http://localhost:1/v1')

    def post(body, retries=3):
        raise RuntimeError('model API error 402: insufficient credit')
    monkeypatch.setattr(b, 'post', post)
    with pytest.raises(RuntimeError, match='402'):
        b.open('system', []).send('go')


def test_the_reply_cap_is_halved_while_the_context_cannot_hold_it(monkeypatch):
    from shijinshi.llm import TrialTooLong
    b, caps, ctx = OpenAICompatible('m', 'http://localhost:1/v1', max_tokens=32000), [], 32768
    room = {'prompt': 3000}

    def post(body, retries=3):      # vLLM's words: "at least N input tokens" is the context minus the cap, not the prompt
        cap = body['max_tokens']
        caps.append(cap)
        if cap + room['prompt'] > ctx:
            raise TrialTooLong(f"model API error 400: This model's maximum context length is {ctx} tokens. However, you "
                               f"requested {cap} output tokens and your prompt contains at least {ctx - cap + 1} input tokens")
        return answer()
    monkeypatch.setattr(b, 'post', post)
    session = b.open('system', TOOLS)
    session.send('go')
    assert caps == [32000, 16000]
    room['prompt'] = 20000                              # the conversation grows: halved again, and kept
    session.send('more')
    assert caps[2:] == [16000, 8000] and b.max_tokens == 32000
    room['prompt'] = 32000                              # no room for even 1024 tokens: this trial is too long
    with pytest.raises(TrialTooLong):
        session.send('and more')
    assert caps[4:] == [8000, 4000, 2000]                # 1000 would be under 1024


def test_a_channel_marker_left_on_a_tool_name_is_cut_off(monkeypatch):
    # vLLM 0.26 with gpt-oss: in one batch 577 of gpt-oss-20b's 3,472 calls came back as
    # "run_command<|channel|>commentary"; the machine answered "unknown tool", and the model went round in circles
    b = OpenAICompatible('m', 'http://localhost:1/v1')
    sent = []

    def post(body, retries=3):
        sent.append([dict(x) for x in body['messages']])
        return answer(calls=[{'id': 'c1', 'type': 'function',
                              'function': {'name': 'run_command<|channel|>commentary', 'arguments': '{"command": "ls"}'}}])
    monkeypatch.setattr(b, 'post', post)
    session = b.open('system', TOOLS)
    reply = session.send('go')
    assert reply.calls[0].name == 'run_command' and reply.calls[0].args == {'command': 'ls'}
    session.send(results=[('c1', 'a.txt')])
    assert sent[1][-2]['tool_calls'][0]['function']['name'] == 'run_command'
