"""Talking to a model. The engine needs one thing from a model: a conversation in which it can call the four
read-only tools (ls, grep, read, places) and then answer. Each backend offers that as a Session.

  Claude            the Anthropic API through the official SDK (`pip install -e ".[claude]"` in the tool's folder);
  OpenAICompatible  any server that speaks /chat/completions with tool calling (hosted or local), stdlib only;
  Scripted          canned replies, for tests.

Configuration comes from flags or the environment:
  SHIJINSHI_MODEL                           the model name
  ANTHROPIC_API_KEY                            for Claude models
  SHIJINSHI_BASE_URL / OPENAI_BASE_URL      for the OpenAI-compatible backend (default https://api.openai.com/v1)
  SHIJINSHI_API_KEY  / OPENAI_API_KEY
"""
from __future__ import annotations

import json
import re
import os
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field


@dataclass
class Call:
    id: str
    name: str
    args: dict


@dataclass
class Reply:
    text: str = ''
    calls: list = field(default_factory=list)
    cut_off: bool = False          # the model ran out of room before it finished
    stop: str = ''                 # why the model stopped, in the API's own word (a refusal is an outcome, not an error)
    thinking: str = ''             # what the API showed of the model's reasoning, if anything


def parse_json(text: str, need: tuple = ()):
    """The last JSON object in a reply that has the keys asked for, whatever prose or code fence surrounds it.
    Asking for keys matters when a reply was cut off: the last complete object is then some inner one. Objects are
    found with a real JSON decoder, because the code a table quotes is full of braces."""
    text = text or ''
    decoder, found, at = json.JSONDecoder(), None, text.find('{')
    while at != -1:
        try:
            value, end = decoder.raw_decode(text, at)
        except ValueError:
            at = text.find('{', at + 1)
            continue
        if isinstance(value, dict) and all(k in value for k in need):
            found = value
        at = text.find('{', end)
    return found


class TrialTooLong(Exception):
    """One conversation outgrew the model's context. That trial is lost (and said); the others go on."""


class ServerKeptFailing(Exception):
    """The model server failed the same request every time (for one model, replies it could not parse). That trial is
    lost (and said); the others go on. Not a RuntimeError, which stops the whole run."""


class OutOfBudget(Exception):
    """The run has used the tokens it was allowed. What is unfinished stays unsettled."""


class Usage:
    """Token and call counts, safe to add to from several threads, with an optional ceiling on tokens."""

    def __init__(self, limit: int = 0):
        self._lock = threading.Lock()
        self.limit = limit
        self.calls = self.input = self.output = self.cache_read = self.cache_write = 0

    def total(self) -> int:
        return self.input + self.output + self.cache_read + self.cache_write

    def check(self) -> None:
        if self.limit and self.total() >= self.limit:
            raise OutOfBudget(f'token budget of {self.limit} reached')

    def add(self, input=0, output=0, cache_read=0, cache_write=0):
        with self._lock:
            self.calls += 1
            self.input += int(input or 0)
            self.output += int(output or 0)
            self.cache_read += int(cache_read or 0)
            self.cache_write += int(cache_write or 0)

    def snapshot(self) -> dict:
        return {'calls': self.calls, 'input_tokens': self.input, 'output_tokens': self.output,
                'cache_read_tokens': self.cache_read, 'cache_write_tokens': self.cache_write}


class Backend:
    """A model. open() starts one conversation; a Session's send() carries either the user's text or tool results."""
    name = ''
    model = ''

    def __init__(self):
        self.usage = Usage()

    def open(self, system: str, tools: list) -> 'Session':
        raise NotImplementedError


class Session:
    """One conversation. `usage` counts what this conversation alone has cost; the backend's counts all of them."""

    def __init__(self, backend: 'Backend'):
        self.b, self.usage = backend, Usage()

    def count(self, *a, **k) -> None:
        self.usage.add(*a, **k)
        self.b.usage.add(*a, **k)

    def send(self, text: str = '', results: list = (), shared: str = '', final: bool = False) -> Reply:
        """`results` is [(call id, output text)], answering the calls of the previous reply. `shared` is text that
        other conversations of the same kind start with too (a whole document, asked about sentence by sentence):
        it goes first, and a backend that can keep a prefix warm between requests does so. `final` asks for an
        answer in words: the model may not call a tool in this reply."""
        raise NotImplementedError


# --- Claude, through the official SDK ---

class Claude(Backend):
    name = 'claude'

    def __init__(self, model: str, max_tokens: int = 32000, thinking: bool = True, client=None):
        super().__init__()
        self.model, self.max_tokens, self.thinking = model, max_tokens, thinking
        if client is None:
            try:
                import anthropic
            except ImportError:
                raise RuntimeError('The Claude backend needs the Anthropic SDK: run pip install -e ".[claude]" '
                                   "in shijinshi's own folder (the one with pyproject.toml)") from None
            # Ride out a dropped connection, and give up on a stream that has gone silent for three minutes rather
            # than wait the default ten; a refusal still stops the run.
            client = anthropic.Anthropic(max_retries=6, timeout=anthropic.Timeout(600.0, read=180.0, write=30.0, connect=15.0))
        self.client = client

    def open(self, system, tools):
        return _ClaudeSession(self, system, [{'name': t['name'], 'description': t['description'],
                                              'input_schema': t['parameters']} for t in tools])


class _ClaudeSession(Session):
    def __init__(self, backend: Claude, system: str, tools: list):
        super().__init__(backend)
        self.system, self.tools, self.messages = system, tools, []

    def send(self, text='', results=(), shared='', final=False):
        content = [{'type': 'tool_result', 'tool_use_id': cid, 'content': out or '(no output)'} for cid, out in results]
        if shared:                                  # the next conversation that starts the same way reads it back
            content.append({'type': 'text', 'text': shared, 'cache_control': {'type': 'ephemeral'}})
        if text:
            content.append({'type': 'text', 'text': text})
        self.messages.append({'role': 'user', 'content': content})
        extra = {'thinking': {'type': 'adaptive'}} if self.b.thinking else {}
        if self.tools:
            extra['tools'] = self.tools
            if final:
                extra['tool_choice'] = {'type': 'none'}
        # A conversation with tools only ever grows, so a moving cache breakpoint at its end makes each turn re-read
        # the last. A single question has nothing after it: writing it to the cache would cost and never pay back.
        if self.tools:
            extra['cache_control'] = {'type': 'ephemeral'}
        r = None
        for attempt in range(4):                    # streamed, so that a long table does not time the request out
            try:
                with self.b.client.messages.stream(model=self.b.model, max_tokens=self.b.max_tokens, system=self.system,
                                                   messages=self.messages, **extra) as stream:
                    r = stream.get_final_message()
                break
            except Exception as e:
                status = getattr(e, 'status_code', None)
                refused = isinstance(status, int) and 400 <= status < 500 and status != 429
                if refused or attempt == 3:         # a refusal is final; so is a line that stays dead: stop the run
                    self.messages.pop()
                    raise RuntimeError(f'model API error ({type(e).__name__}): {str(e)[:300]}') from None
                time.sleep(5 * (attempt + 1))       # a dropped or stalled stream: the same request again
        u = r.usage
        self.count(u.input_tokens, u.output_tokens, getattr(u, 'cache_read_input_tokens', 0),
                   getattr(u, 'cache_creation_input_tokens', 0))
        if r.content:
            self.messages.append({'role': 'assistant', 'content': r.content})     # as received, thinking blocks included
        else:                                       # a refusal can come back empty: the conversation ends here
            self.messages.pop()
        return Reply(''.join(b.text for b in r.content if b.type == 'text'),
                     [Call(b.id, b.name, dict(b.input or {})) for b in r.content if b.type == 'tool_use'],
                     cut_off=r.stop_reason == 'max_tokens', stop=r.stop_reason or '',
                     thinking='\n'.join(getattr(b, 'thinking', '') or '' for b in r.content if b.type == 'thinking').strip())


# --- any /chat/completions server ---

class OpenAICompatible(Backend):
    name = 'openai-compatible'

    def __init__(self, model: str, base_url: str = '', api_key: str = '', max_tokens: int = 4000, timeout: int = 600,
                 temperature=None):
        super().__init__()
        self.model, self.max_tokens, self.timeout = model, max_tokens, timeout
        self.temperature = temperature              # None: not sent, the model runs at its own default
        self.max_key = 'max_tokens'                 # reasoning models want max_completion_tokens: learned from a 400
        self.base_url = (base_url or os.environ.get('SHIJINSHI_BASE_URL') or os.environ.get('OPENAI_BASE_URL')
                         or 'https://api.openai.com/v1').rstrip('/')
        self.api_key = api_key or os.environ.get('SHIJINSHI_API_KEY') or os.environ.get('OPENAI_API_KEY') or 'none'

    def open(self, system, tools):
        return _ChatSession(self, system, [{'type': 'function', 'function': t} for t in tools])

    def post(self, body: dict, retries: int = 5) -> dict:
        data = json.dumps(body, ensure_ascii=False).encode()
        for attempt in range(retries):
            try:
                req = urllib.request.Request(self.base_url + '/chat/completions', data=data, headers={
                    'Content-Type': 'application/json', 'Authorization': f'Bearer {self.api_key}'})
                with urllib.request.urlopen(req, timeout=self.timeout) as r:
                    return json.loads(r.read())
            except urllib.error.HTTPError as e:
                said = e.read().decode(errors='replace')[:300]
                if e.code == 400 and re.search(r'context length|maximum context|too many tokens|greater than max_model_len',
                                               said, re.I):
                    raise TrialTooLong(f'model API error {e.code}: {said}') from None    # this conversation only
                if e.code >= 500 and attempt == retries - 1:    # e.g. a reply the server could not parse: this trial only
                    raise ServerKeptFailing(f'model API error {e.code} after {retries} tries: {said}') from None
                if e.code < 500 and e.code != 429 or attempt == retries - 1:    # a refusal is final; say what it said
                    raise RuntimeError(f'model API error {e.code}: {said}') from None
            except OSError:
                if attempt == retries - 1:
                    raise
            time.sleep(3 * (attempt + 1))
        raise RuntimeError('unreachable')


class _ChatSession(Session):
    def __init__(self, backend: OpenAICompatible, system: str, tools: list):
        super().__init__(backend)
        self.tools = tools
        self.messages = [{'role': 'system', 'content': system}]
        self.cap = 0        # a smaller reply cap this conversation was told to use (its context is filling up)

    def _ask(self, final: bool) -> dict:
        """One request. A model that refuses `max_tokens` or a temperature says so in a 400: the backend remembers
        and asks again the way the model wants; any other refusal is final. When the prompt and the reply cap
        together outgrow the context, the cap is halved for the rest of this conversation (vLLM's refusal does not
        say how long the prompt is: its "at least N input tokens" is the context minus the cap); once it would fall
        under 1024 the conversation is too long, and only that trial is lost."""
        b = self.b
        for _ in range(10):
            body = {'model': b.model, 'messages': self.messages, b.max_key: self.cap or b.max_tokens}
            if b.temperature is not None:
                body['temperature'] = b.temperature
            if self.tools:
                body['tools'] = self.tools
                if final:
                    body['tool_choice'] = 'none'
            try:
                return b.post(body)
            except TrialTooLong:
                half = (self.cap or b.max_tokens) // 2
                if half < 1024:
                    raise
                self.cap = half
            except RuntimeError as e:
                said = str(e)
                if ' 400' in said and 'max_completion_tokens' in said and b.max_key == 'max_tokens':
                    b.max_key = 'max_completion_tokens'
                elif ' 400' in said and 'temperature' in said and b.temperature is not None:
                    b.temperature = None
                else:
                    raise
        raise RuntimeError('model API error: no request shape this model accepts')

    def send(self, text='', results=(), shared='', final=False):
        text = '\n\n'.join(t for t in (shared, text) if t)
        self.messages += [{'role': 'tool', 'tool_call_id': cid, 'content': out} for cid, out in results]
        if text:
            self.messages.append({'role': 'user', 'content': text})
        resp = self._ask(final)
        u = resp.get('usage') or {}
        cached = int((u.get('prompt_tokens_details') or {}).get('cached_tokens') or 0)
        self.count(int(u.get('prompt_tokens') or 0) - cached, u.get('completion_tokens'), cached)
        m = resp['choices'][0]['message']
        stop = resp['choices'][0].get('finish_reason') or ''
        cut_off = stop == 'length'
        text_out = m.get('content') or ''
        if m.get('refusal') and not text_out:
            text_out, stop = f'[the model declined: {m["refusal"]}]', 'refusal'
        if '</think>' in text_out:                  # some reasoning models write their thoughts inline
            text_out = text_out.split('</think>')[-1]
        calls = []
        for c in m.get('tool_calls') or []:
            name = c['function'].get('name') or ''
            if '<|' in name:        # vLLM can leave gpt-oss's channel marker on the name: "run_command<|channel|>commentary"
                c['function']['name'] = name.split('<|')[0].strip()
            try:
                args = json.loads(c['function'].get('arguments') or '{}')
            except ValueError:
                args = {}
            calls.append(Call(c.get('id', ''), c['function']['name'], args if isinstance(args, dict) else {}))
        self.messages.append({'role': 'assistant', 'content': m.get('content') or '',
                              **({'tool_calls': m['tool_calls']} if m.get('tool_calls') else {})})
        return Reply(text_out, calls, cut_off, stop=stop)


# --- canned replies, for tests ---

class Scripted(Backend):
    """`script(system, sent)` returns the next Reply for a conversation, given everything sent so far in it."""
    name = 'scripted'
    model = 'scripted'

    def __init__(self, script):
        super().__init__()
        self.script, self.sessions = script, []

    def open(self, system, tools):
        s = _ScriptedSession(self, system)
        self.sessions.append(s)
        return s


class _ScriptedSession(Session):
    def __init__(self, backend: Scripted, system: str):
        super().__init__(backend)
        self.system, self.sent = system, []

    def send(self, text='', results=(), shared='', final=False):
        text = '\n\n'.join(t for t in (shared, text) if t)
        self.sent.append({'text': text, 'results': list(results)})
        self.count(input=len(text) // 4, output=1)
        reply = self.b.script(self.system, self.sent)
        return reply if isinstance(reply, Reply) else Reply(json.dumps(reply))


def backend_for(model: str, kind: str = '', base_url: str = '', api_key: str = '', temperature=None,
                reply_tokens: int = 0) -> Backend:
    """Pick a backend: Claude models go to the Anthropic API unless a base URL or --backend says otherwise.
    reply_tokens caps one reply (thinking included); 0 keeps each backend's own default."""
    model = model or os.environ.get('SHIJINSHI_MODEL') or ''
    if not model:
        raise RuntimeError('No model set. Pass --model or set SHIJINSHI_MODEL.')
    kind = kind or ('claude' if model.startswith('claude') and not base_url else 'openai')
    cap = {'max_tokens': reply_tokens} if reply_tokens else {}
    return Claude(model, **cap) if kind == 'claude' else OpenAICompatible(model, base_url or '', api_key,
                                                                          temperature=temperature, **cap)
