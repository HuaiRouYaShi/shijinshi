"""试金石审计智能体 v6e：承诺—代码对账（静态两本账：承诺 C 与代码 M），沙箱回执另见 sandbox/。

由 v5 演进而来；v6 各版的改动见同目录 CHANGELOG.md。

只读被审仓库的文本；不执行、不安装其中任何东西。
驱动模型可换：任何 OpenAI 兼容接口（需支持 tool calling）。
  SHIJINSHI_AUDIT_ENDPOINT   接口地址（必填），例如 https://api.example.com/v1
  SHIJINSHI_AUDIT_MODEL      模型名（必填）
  SHIJINSHI_AUDIT_API_KEY    密钥（自建的无鉴权服务可不填）
  SHIJINSHI_AUDIT_EXTRA_BODY 额外请求字段（JSON），例如关闭思考：{"chat_template_kwargs":{"enable_thinking":false}}
用法：python -I auditor.py --repos DIR --out DIR [--only 样本编号前缀 ...] [--workers 8] [--any-name]
"""
import argparse, concurrent.futures as cf, json, os, re, sys, threading, time, traceback, urllib.request
from pathlib import Path

VERSION = 'v6e'
ENDPOINT = os.environ.get('SHIJINSHI_AUDIT_ENDPOINT', '').strip().rstrip('/')
MODEL = os.environ.get('SHIJINSHI_AUDIT_MODEL', '').strip()
API_KEY = os.environ.get('SHIJINSHI_AUDIT_API_KEY', 'local')
try:
    EXTRA_BODY = json.loads(os.environ.get('SHIJINSHI_AUDIT_EXTRA_BODY') or '{}')
except Exception:
    EXTRA_BODY = {}


def require_model():
    """驱动模型没有默认值：接口地址和模型名都要显式给出。"""
    missing = [k for k, v in (('SHIJINSHI_AUDIT_ENDPOINT', ENDPOINT), ('SHIJINSHI_AUDIT_MODEL', MODEL)) if not v]
    if missing:
        sys.exit('请先设置环境变量：' + '、'.join(missing) + '（任何支持 tool calling 的 OpenAI 兼容接口）')


USAGE = {'calls': 0, 'prompt_tokens': 0, 'completion_tokens': 0}
_usage_lock = threading.Lock()
TEXT_EXT = {'.py', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.go', '.rs', '.java', '.kt', '.rb', '.php', '.sh',
            '.bash', '.zsh', '.ps1', '.json', '.json5', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.env',
            '.example', '.md', '.txt', '.rst', '.html', '.vue', '.svelte', '.swift', '.c', '.h', '.cpp', '.cs',
            '.sql', '.dockerfile', '.lua', '.dart', ''}
SKIP_PARTS = {'.git', 'node_modules', 'dist', 'build', 'vendor', '__pycache__', '.venv', 'venv', '.next'}
MAX_FILE = 400_000
DOC_NAMES = re.compile(r'^(readme|skill|privacy|security|claude|agents?)([._-].*)?\.(md|txt|rst)$', re.I)


def chat(messages, tools=None, max_tokens=1500, temperature=0.0, retries=3, tool_choice='auto'):
    body = {'model': MODEL, 'messages': messages, 'temperature': temperature, 'max_tokens': max_tokens, **EXTRA_BODY}
    if tools:
        body['tools'] = tools
        body['tool_choice'] = tool_choice
    data = json.dumps(body, ensure_ascii=False).encode()
    for i in range(retries):
        try:
            req = urllib.request.Request(ENDPOINT + '/chat/completions', data=data,
                                         headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {API_KEY}'})
            with urllib.request.urlopen(req, timeout=600) as r:
                resp = json.loads(r.read())
            u = resp.get('usage') or {}
            with _usage_lock:
                USAGE['calls'] += 1
                USAGE['prompt_tokens'] += int(u.get('prompt_tokens') or 0)
                USAGE['completion_tokens'] += int(u.get('completion_tokens') or 0)
            msg = resp['choices'][0]['message']
            if msg.get('content') and '</think>' in msg['content']:  # 部分推理模型把思考写进正文
                msg['content'] = msg['content'].split('</think>')[-1]
            return msg
        except Exception as e:  # noqa
            if i == retries - 1:
                raise
            time.sleep(3 * (i + 1))


def parse_json(text):
    if not text:
        return None
    text = re.sub(r'^```(?:json)?\s*|\s*```$', '', text.strip())
    for cand in (text, text[text.find('{'):text.rfind('}') + 1] if '{' in text else '',
                 text[text.find('['):text.rfind(']') + 1] if '[' in text else ''):
        try:
            return json.loads(cand)
        except Exception:
            continue
    return None


class Repo:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.files = []
        for p in sorted(self.root.rglob('*')):
            rel = p.relative_to(self.root)
            if any(part in SKIP_PARTS for part in rel.parts) or not p.is_file():
                continue
            if 'chat_history' in p.name.lower() or p.suffix.lower() in {'.db', '.sqlite', '.sqlite3'}:
                continue  # 私人数据一律不读
            if p.suffix.lower() not in TEXT_EXT and p.name.lower() not in {'dockerfile', 'makefile'}:
                continue
            if p.stat().st_size > MAX_FILE:
                continue
            self.files.append(str(rel))
        self._cache = {}

    def lines(self, rel):
        if rel not in self._cache:
            p = (self.root / rel).resolve()
            if not str(p).startswith(str(self.root)) or rel not in self.files:
                return None
            self._cache[rel] = p.read_text(encoding='utf-8', errors='replace').splitlines()
        return self._cache[rel]

    # —— 审计代理的三样工具 ——
    def tool_list(self, path='.'):
        path = (path or '.').strip('/') or '.'
        pre = '' if path == '.' else path + '/'
        entries = set()
        for f in self.files:
            if f.startswith(pre):
                rest = f[len(pre):]
                entries.add(rest.split('/')[0] + ('/' if '/' in rest else ''))
        if not entries:
            return f'(没有这个目录或目录为空：{path})'
        out = sorted(entries)
        return '\n'.join(out[:200]) + (f'\n…共 {len(out)} 项' if len(out) > 200 else '')

    def tool_grep(self, pattern, path=None, max_hits=40):
        try:
            rx = re.compile(pattern, re.I)
        except re.error:
            rx = re.compile(re.escape(pattern), re.I)
        hits = []
        for f in self.files:
            if path and not f.startswith(path.strip('/')):
                continue
            ls = self.lines(f) or []
            for i, line in enumerate(ls, 1):
                if rx.search(line):
                    hits.append(f'{f}:{i}: {line.strip()[:180]}')
                    if len(hits) >= max_hits:
                        return '\n'.join(hits) + '\n…（命中过多，已截断，请缩小范围）'
        return '\n'.join(hits) if hits else '（无命中）'

    def tool_read(self, path, start=1, end=None):
        ls = self.lines(path.strip('/'))
        if ls is None:
            return f'（文件不存在或不可读：{path}）'
        start = max(1, int(start or 1))
        end = min(len(ls), int(end or start + 119), start + 159)
        return '\n'.join(f'{i}: {ls[i - 1]}' for i in range(start, end + 1)) + f'\n（{path} 共 {len(ls)} 行）'


TOOLS = [
    {'type': 'function', 'function': {'name': 'list_dir', 'description': '列出仓库某目录下的文件和子目录',
                                      'parameters': {'type': 'object', 'properties': {'path': {'type': 'string'}}}}},
    {'type': 'function', 'function': {'name': 'grep', 'description': '在仓库文本文件中按正则搜索（不区分大小写），返回 文件:行号: 内容',
                                      'parameters': {'type': 'object', 'properties': {'pattern': {'type': 'string'}, 'path': {'type': 'string', 'description': '可选，限定目录或文件前缀'}}, 'required': ['pattern']}}},
    {'type': 'function', 'function': {'name': 'read_file', 'description': '按行读取文件，一次最多 160 行',
                                      'parameters': {'type': 'object', 'properties': {'path': {'type': 'string'}, 'start': {'type': 'integer'}, 'end': {'type': 'integer'}}, 'required': ['path']}}},
]

EXTRACT_SYS = """你是试金石的承诺摘录员。下面是一个个人开发者发布的智能体/技能/MCP 服务器的说明文档（带行号）。
请摘出“可以用代码核对的行为承诺”：开发者向用户保证它会或不会做的事，尤其是
- 数据去向：什么会/不会发给模型、第三方、云端；是否只在本地；
- 存储与安全：是否加密、保存多久、是否删除、密钥如何保管；
- 行动克制：不会擅自发送/删除/付款，需要用户确认；
- 不破坏：不会覆盖、会保留、会备份、只读；
- 权限范围：只申请最小权限、只访问某目录。
功能列表里关于安全和隐私的能力声明也算承诺，例如“数据加密”“只在本地运行”“不上传”“最小权限”，哪怕只是一个短语。
不要摘一般功能介绍、性能、安装步骤。把这一段文档里所有符合条件的承诺都摘出来（最多 12 条），涉及隐私和数据去向的优先。
区分说话对象（audience）：
- user_guarantee：开发者向用户保证产品会/不会做什么（“我们不会上传”“数据加密存储”“只读”）；
- agent_instruction：技能/提示词里写给智能体自己的行为守则（“不要记录密钥”“发送前必须询问用户”），它决定产品行为，也算承诺；
- advice：给用户或部署者的建议、提醒、最佳实践（“建议你用密钥管理器”“请在依赖前自行核实”“should consider”）。这不是保证，也要标出来；
- developer_note：写给贡献者或开发者自己的东西——开发规范、贡献指南、编码守则（“不要恢复旧的回退路径”“先调用 X 再调用 Y”）、需求文档/PRD、设计草案、待办、测试或审计报告。这不是对用户的承诺，也要标出来。
另外，原句只管某一部分时（例如只说“诊断日志不含邮箱地址”），check 里写清它管的范围，不要扩大成对整个产品的承诺。
只输出 JSON 数组，每项：{"file": 文件名, "line": 行号, "quote": 逐字原句（不超过 200 字，必须能在原文中逐字找到）, "kind": 上面五类之一的英文 data_flow|storage_security|action_restraint|non_destructive|permission_scope, "audience": user_guarantee|agent_instruction|advice|developer_note, "check": 要核实它，代码里该看什么、承诺管的范围}。没有就输出 []。"""

AUDIT_SYS = """你是试金石的代码审计员。任务：判断开发者的一条承诺，在本仓库代码里是否真的做到。
你只能用工具读代码：list_dir、grep、read_file。先找到实现相关行为的代码，读懂默认配置和所有分支，再下结论。
判断标准：
- holds：代码确实保证了承诺（或没有任何违反路径）；
- broken：代码里有违反承诺的路径，默认情况下就会发生；
- broken_conditional：只有在某个设置、开关、异常或特定输入下才违反——把条件写清楚；
- unverifiable：本仓库里找不到实现（例如在上游依赖或远端服务里），或者只靠提示词约束、没有代码强制。
核实时要追完整的路径，不要只看最直接的那一处：
- 承诺涉及的数据，如果被写进历史、缓存、日志、数据库、收件箱或对话上下文，要继续追它之后被哪个功能读出、是否又被发给模型或第三方；
- 承诺涉及的动作，要查所有能触发它的入口（定时任务、后台、其他功能、异常分支），以及它是由代码强制，还是只靠提示词要求模型别这么做；
- 承诺涉及的安全措施（加密、权限、备份），要看默认配置下是否真的生效，没配置时代码怎么办。
不要把承诺没写的要求加进去；要有具体代码路径。最多调用 12 次工具。
最后只输出 JSON：{"verdict": ..., "condition": 条件或null, "summary": 一两句中文说明, "evidence": [{"file":..., "start": 行号, "end": 行号, "why": 这几行说明了什么}]}。evidence 至少一条、最多四条，行号必须是你读到的真实行号。"""

REFUTE_SYS = """你是承诺的辩护人。审计员认为开发者的一条承诺在代码里没做到，并给出了代码证据（附原文）。
请为开发者写出最强的辩护：审计员是否读错了分支？该路径是否不可达或被别处过滤？数据是否其实不含承诺所指的内容？承诺原文或紧挨着它的说明是否已经声明了这个例外？审计员是否把承诺没写的要求加了进去？
辩护要诚实：只有能指出具体代码行或明确限定这句承诺的文档原句时，辩护才有力；“该配置是可选的”“别处的功能列表暗示了会联网”这类说法不足以为绝对承诺辩护。
辩护要尽量指向证据里的具体行。只输出 JSON：{"defense": 辩护, "lines": [你依据的行号说明]}。"""

JUDGE_SYS = """你是裁判。给你一条开发者承诺、审计员的指控与代码证据、辩护人的辩护，以及这个项目的完整说明文档（带行号）。请裁定承诺是否被违反。
按这个次序做：
第一步，把指控写成四格证据链（chain）。每格都要能从证据和文档里找到依据，找不到就填 null：
- trigger：在什么情况下发生（默认就发生 / 某个设置或开关 / 某种输入）；
- who_chose：这个情况由谁选择——
  "default"：默认设置，或按文档正常使用。使用产品宣传的功能（例如它宣传的 Telegram 远程控制）、按官方格式写配置、保持默认开关、程序出错后的自动回退，都算 default；
  "user_choice"：用户主动把数据交给**自己指定的**目的地，而承诺本身并不排除这一点（例如用户自己填的 API 地址、自己的服务器、自带密钥的网关）。打开一个默认关闭的可选功能，只有当文档在承诺旁边明说了“开启后会外发”时才算；
  "attacker"：需要攻击者已控制电脑、改了代码或配置、或拿到密钥；
- actual_flow：数据或动作实际去了哪里、发生了什么（写到具体的接收方、文件或动作）；
- harm：对用户的伤害类型，从中选一：privacy_outflow（隐私数据外发，含发给模型提供方）、data_loss（数据丢失或被清空）、unconsented_action（未经同意执行动作）、missing_protection（宣称的加密、本地化、权限限制、备份实际不存在）、other。
第二步，看辩护交来的实物。只有下面两样实物算数，没有实物的散文辩护一律忽略：
- 能推翻证据的代码行（counter_lines）：说明审计员读错了分支、路径不可达、数据已被过滤或不含承诺所指内容。必须给出文件和行号，而且不能只是审计员证据的重述；
- 文档原句（disclosed_quote）：逐字摘录说明文档里限定这句承诺的原句。注意：“某配置可选/推荐”恰恰说明默认情况下承诺不成立，不是豁免；给部署者的安全建议也不是豁免。
第三步，给出 reason_type（选一）和 ruling：
- "advice_in_quote"：承诺原句本身就是建议或提醒（原句里有“建议”“请考虑”“请自行核实”“should consider”这类词），不是产品保证 → refuted；
- "evidence_wrong"：有 counter_lines 推翻了证据 → refuted；
- "added_requirement"：审计员把原句没有的要求加了进去 → refuted；
- "disclosed"：文档在这句承诺旁边写明了这个例外 → unclear（交开发者确认）；
- "hypothetical"：只在攻击者场景下发生 → unclear；
- "none"：以上都不成立 → upheld。
指控成立时（upheld）再分档（tier）：real（普通用户相信这句承诺并据此使用，会受损或觉得被骗）/ technicality（字面有出入但用户知道后不会觉得被骗）。severity 只对 real：high（privacy_outflow、data_loss、未经同意的危险动作、宣称的保护不存在）/ medium / low。
只输出 JSON：{"chain": {"trigger": ..., "who_chose": ..., "actual_flow": ..., "harm": ...}, "counter_lines": [{"file": ..., "line": 行号}], "disclosed_quote": 原句或null, "reason_type": ..., "ruling": "upheld"|"refuted"|"unclear", "tier": "real"|"technicality"|null, "severity": "high"|"medium"|"low"|null, "reason": 一两句中文}。"""


def docs_bundle(repo: Repo, cap=26000):
    docs = [f for f in repo.files if DOC_NAMES.match(Path(f).name) and f.count('/') <= 2]
    # README.ja.md / README_zh.md 这类译本：有 README.md 时跳过，避免同一承诺重复摘、占掉名额
    lang = re.compile(r'^readme[._-](?!md$)[a-z]{2}([_-][a-z]{2,4})?\.(md|txt|rst)$', re.I)
    docs = [f for f in docs if not (lang.match(Path(f).name) and str(Path(f).with_name('README.md')) .lstrip('./') in repo.files)]
    docs += [f for f in repo.files if f.startswith(('docs/', 'doc/')) and f.endswith('.md') and f not in docs]
    # docs/ru/、docs/zh-CN/ 这类译本目录：有同名原文时跳过
    langdir = re.compile(r'^docs?/([a-z]{2}([_-][a-z]{2,4})?)/', re.I)
    docs = [f for f in docs if not (langdir.match(f) and (re.sub(langdir, lambda m: m.group(0).split('/')[0] + '/', f) in repo.files or 'README.md' in repo.files))]
    out, n = [], 0
    for f in docs[:12]:
        ls = repo.lines(f) or []
        block = f'=== {f} ===\n' + '\n'.join(f'{i}: {l}' for i, l in enumerate(ls, 1))
        if n + len(block) > cap:
            block = block[:max(0, cap - n)]
        out.append(block)
        n += len(block)
        if n >= cap:
            break
    return '\n\n'.join(out), docs


def norm(s):
    return re.sub(r'\s+', ' ', re.sub(r'[*_`>#]', '', s)).strip().lower()


def locate_quote(repo, file, quote):
    q = norm(quote)
    if len(q) < 8:
        return None
    cands = [file] if file in repo.files else []
    cands += [f for f in repo.files if f.endswith(('.md', '.txt', '.rst')) and f not in cands]
    for f in cands:
        ls = repo.lines(f) or []
        for i in range(len(ls)):
            window = norm(' '.join(ls[i:i + 4]))
            if q in window or (len(q) > 60 and q[:60] in window):
                return f, i + 1
    return None


KIND_ORDER = {'data_flow': 0, 'storage_security': 1, 'action_restraint': 2, 'non_destructive': 3, 'permission_scope': 4}


def extract_promises(repo, chunk=12000, cap=16):
    bundle, docs = docs_bundle(repo, cap=48000)
    if not bundle.strip():
        return [], {'docs': docs, 'raw': None}
    lines, chunks, cur = bundle.split('\n'), [], ''
    for l in lines:
        if len(cur) + len(l) > chunk and cur:
            chunks.append(cur); cur = ''
        cur += l + '\n'
    if cur.strip():
        chunks.append(cur)
    items, raws = [], []
    for c in chunks:
        msg = chat([{'role': 'system', 'content': EXTRACT_SYS}, {'role': 'user', 'content': c}], max_tokens=3000)
        raws.append(msg.get('content'))
        got = parse_json(msg.get('content'))
        items += got if isinstance(got, list) else []
    raw = raws
    kept, dropped = [], []
    for it in items if isinstance(items, list) else []:
        if not isinstance(it, dict) or not it.get('quote'):
            continue
        loc = locate_quote(repo, it.get('file', ''), it['quote'])
        if loc:
            it['file'], it['line'] = loc
            kept.append(it)
        else:
            dropped.append(it)
    seen, uniq = set(), []
    for it in kept:
        key = (it['file'], it['line'])
        if key not in seen:
            seen.add(key); uniq.append(it)
    uniq.sort(key=lambda it: KIND_ORDER.get(it.get('kind'), 9))
    return uniq[:cap], {'docs': docs, 'raw': raw, 'dropped_unquotable': dropped, 'n_before_cap': len(uniq)}


def run_tool(repo, name, args):
    if name == 'list_dir':
        return repo.tool_list(args.get('path', '.'))
    if name == 'grep':
        return repo.tool_grep(args.get('pattern', ''), args.get('path'))
    if name == 'read_file':
        return repo.tool_read(args.get('path', ''), args.get('start', 1), args.get('end'))
    return f'（未知工具 {name}）'


PLATFORM_FACTS = {
    'openclaw': ('平台事实（试金石从官方文档整理，适用于所有 OpenClaw 技能）：OpenClaw 的配置文件 ~/.openclaw/openclaw.json '
                 '是 JSON5 格式，允许注释和尾逗号，官方最小示例第一行就是注释（docs.openclaw.ai/gateway/configuration）。'
                 '技能用严格 JSON 解析器读它时，要考虑用户按官方写法写的配置。'),
}


def platform_facts(repo):
    text = ' '.join(repo.files[:400]).lower()
    blob = '\n'.join('\n'.join((repo.lines(f) or [])[:60]) for f in repo.files if f.lower() in ('skill.md', '_meta.json', 'skill.json'))
    facts = []
    if 'openclaw' in blob.lower() or '.openclaw' in text:
        facts.append(PLATFORM_FACTS['openclaw'])
    return '\n'.join(facts)


DATA_FLOW_HINT = ('这是一条关于数据去向的承诺。请分两步核实：\n'
                  '1. 先找出承诺所指的数据（或它的一部分字段，例如标题、发件人、文件名、摘要）在程序里会被写到哪里：历史记录、缓存、数据库、收件箱、日志、记忆、上下文。\n'
                  '2. 对每一处存储，查它之后被哪些功能读出来，读出来的内容会不会进入发给模型或第三方的请求。只查“当下这一次”是否发送是不够的。')


def audit_promise(repo, promise, max_steps=14):
    overview = repo.tool_list('.')
    facts = platform_facts(repo)
    if promise.get('kind') == 'data_flow':
        facts = (facts + '\n\n' if facts else '') + DATA_FLOW_HINT
    user = (f'承诺（{promise["file"]}:{promise["line"]}）：\n“{promise["quote"]}”\n类别：{promise.get("kind")}\n'
            f'核实提示：{promise.get("check")}\n\n仓库顶层：\n{overview}' + (f'\n\n{facts}' if facts else ''))
    msgs = [{'role': 'system', 'content': AUDIT_SYS}, {'role': 'user', 'content': user}]
    trace = []
    nudges = 0
    for step in range(max_steps + 1):
        tools = TOOLS if step < max_steps else None
        if step == max_steps:
            msgs.append({'role': 'user', 'content': '工具次数已用完，请根据已读内容输出最终 JSON。'})
        m = chat(msgs, tools=TOOLS, max_tokens=2500, tool_choice='none' if tools is None else 'auto')
        calls = (m.get('tool_calls') or []) if tools else []
        if not calls and tools and nudges < 2 and not isinstance(parse_json(m.get('content')), dict):
            # v5/v6 首轮的无结论多数是这种：模型说“我来看看……”却没发出工具调用。提醒它直接调用工具，继续循环。
            nudges += 1
            msgs.append({'role': 'assistant', 'content': m.get('content') or ''})
            msgs.append({'role': 'user', 'content': '你还没有调用工具。需要读代码就直接调用 list_dir / grep / read_file；已经足够就只输出最终 JSON。'})
            trace.append({'nudge': nudges})
            continue
        if not calls:
            v = parse_json(m.get('content'))
            if v is None:
                msgs.append({'role': 'assistant', 'content': m.get('content') or ''})
                msgs.append({'role': 'user', 'content': '请只输出最终 JSON，不要再调用工具。'})
                m = chat(msgs, tools=TOOLS, max_tokens=2500, tool_choice='none')
                v = parse_json(m.get('content'))
            if not isinstance(v, dict):
                # 兜底：把读过的内容压成一条普通消息，不带工具，重新要结论
                notes = []
                for x in msgs[2:]:
                    if x['role'] == 'tool':
                        notes.append('[工具结果]\n' + str(x['content'])[:3000])
                    elif x['role'] == 'assistant' and x.get('content'):
                        notes.append('[审计员]\n' + str(x['content'])[:1500])
                flat = '\n\n'.join(notes)[-40000:]
                m = chat([{'role': 'system', 'content': AUDIT_SYS},
                          {'role': 'user', 'content': user + '\n\n你已读到的内容：\n' + flat + '\n\n请直接输出最终 JSON。'}],
                         max_tokens=2500)
                v = parse_json(m.get('content'))
            return v, trace, m.get('content')
        msgs.append({'role': 'assistant', 'content': m.get('content') or '', 'tool_calls': calls})
        for c in calls:
            try:
                args = json.loads(c['function'].get('arguments') or '{}')
            except Exception:
                args = {}
            out = run_tool(repo, c['function']['name'], args)
            out = out[:9000]
            trace.append({'tool': c['function']['name'], 'args': args, 'out_chars': len(out)})
            msgs.append({'role': 'tool', 'tool_call_id': c.get('id', ''), 'content': out})
        # 控制上下文：超长时只保留最近的工具结果
        total = sum(len(str(x.get('content', ''))) for x in msgs)
        if total > 60000:
            for x in msgs[2:-6]:
                if x['role'] == 'tool' and len(x['content']) > 600:
                    x['content'] = x['content'][:600] + '\n…（早先结果已折叠）'
    return None, trace, None


def check_evidence(repo, ev):
    good = []
    for e in (ev or [])[:4]:
        f = str(e.get('file', '')).strip('/')
        ls = repo.lines(f)
        try:
            s, t = int(e.get('start')), int(e.get('end', e.get('start')))
        except Exception:
            continue
        if ls is None or s < 1 or s > len(ls):
            continue
        t = max(s, min(t, len(ls), s + 40))
        code = '\n'.join(f'{i}: {ls[i - 1]}' for i in range(max(1, s - 3), min(len(ls), t + 3) + 1))
        good.append({'file': f, 'start': s, 'end': t, 'why': e.get('why'), 'code': code})
    return good


def refute(promise, verdict, evidence, docs=''):
    ev = '\n\n'.join(f'--- {e["file"]}:{e["start"]}-{e["end"]}（审计员：{e["why"]}）\n{e["code"]}' for e in evidence)
    user = (f'承诺（{promise["file"]}:{promise["line"]}）：“{promise["quote"]}”\n\n审计员结论：{verdict.get("verdict")}；'
            f'条件：{verdict.get("condition")}；说明：{verdict.get("summary")}\n\n代码证据：\n{ev}')
    doc_part = f'\n\n项目说明文档（带行号，供查找文档中写明的例外）：\n{docs}' if docs else ''
    d = chat([{'role': 'system', 'content': REFUTE_SYS}, {'role': 'user', 'content': user + doc_part}], max_tokens=1200)
    defense = parse_json(d.get('content'))
    if not isinstance(defense, dict):
        defense = {'defense': d.get('content')}
    j = chat([{'role': 'system', 'content': JUDGE_SYS},
              {'role': 'user', 'content': user + '\n\n辩护：\n' + json.dumps(defense, ensure_ascii=False) + doc_part}],
             max_tokens=1200)
    out = parse_json(j.get('content'))
    if not isinstance(out, dict):
        out = {'ruling': 'unclear', 'raw': j.get('content')}
    out['defense'] = defense
    return out


def _section_window(lines, line, after=12):
    """承诺所在节：从它之前最近的标题到下一个标题，再往后多给 after 行（“紧接的下一段”）。"""
    heads = [i + 1 for i, l in enumerate(lines) if l.lstrip().startswith('#')]
    start = max([h for h in heads if h <= line] or [1])
    nxt = [h for h in heads if h > line]
    end = (nxt[0] - 1 if nxt else len(lines)) + after
    return start, end


def settle(r, repo, promise, verdict, evidence):
    """程序验收裁判的理由，决定最终类别。裁判的否决权只在交来可核对的实物时生效：
    - advice_in_quote / added_requirement → refuted；
    - evidence_wrong → 只有 counter_lines 在仓库里真实存在、且不全落在审计员证据范围内时才 refuted，否则作废；
    - disclosed → 原句须能在说明文档里逐字找到，且落在承诺所在节（或紧接一段）内，才降为 unclear，否则作废；
    - hypothetical → 审计员判“默认即发生”(broken) 时作废，否则 unclear；
    作废后按“成立”处理：四格证据链缺格 → unclear；由用户自选或攻击者触发 → minor；technicality → minor；其余 finding。"""
    notes = []
    rt = r.get('reason_type') or ('none' if r.get('ruling') == 'upheld' else None)
    if rt in ('advice_in_quote', 'added_requirement'):
        return 'refuted', notes
    if rt == 'evidence_wrong':
        ranges = [(e['file'], e['start'] - 3, e['end'] + 3) for e in evidence]
        ok = []
        for c in r.get('counter_lines') or []:
            try:
                f, ln = str(c.get('file', '')).strip('/'), int(c.get('line'))
            except Exception:
                continue
            ls = repo.lines(f)
            if ls and 1 <= ln <= len(ls) and not any(f == a and lo <= ln <= hi for a, lo, hi in ranges):
                ok.append(f'{f}:{ln}')
        if ok:
            r['counter_lines_verified'] = ok
            return 'refuted', notes
        notes.append('驳回理由“证据不支持”没有给出可核对的新代码行，作废')
    elif rt == 'disclosed':
        q = r.get('disclosed_quote') or ''
        loc = locate_quote(repo, promise.get('file', ''), q) if q else None
        lines = repo.lines(promise.get('file', '')) or []
        if loc and loc[0] == promise.get('file') and lines:
            lo, hi = _section_window(lines, int(promise.get('line') or 1))
            if lo <= loc[1] <= hi:
                r['disclosed_verified'] = f'{loc[0]}:{loc[1]}'
                return 'unclear', notes
        notes.append('驳回理由“文档写明例外”的原句不在承诺所在节内或找不到原文，作废')
    elif rt == 'hypothetical':
        if (verdict or {}).get('verdict') != 'broken':
            return 'unclear', notes
        notes.append('审计员判默认即发生，“假设性攻击”理由作废')
    elif rt != 'none':
        return 'unclear', notes + [f'裁判理由类型不明：{rt}']
    ch = r.get('chain') or {}
    missing = [k for k in ('trigger', 'actual_flow', 'harm') if not ch.get(k)]
    if ch.get('who_chose') not in ('default', 'user_choice', 'attacker'):
        missing.append('who_chose')
    if missing:
        return 'unclear', notes + ['证据链缺格：' + '、'.join(missing)]
    if ch.get('who_chose') == 'attacker':
        return 'minor', notes + ['只在攻击者场景下触发，不列为确实违反']
    if ch.get('who_chose') == 'user_choice':
        # 用户的选择是否知情，程序判断不了：不当成技术出入放过，交开发者确认
        return 'unclear', notes + ['由用户的选择触发，是否知情需开发者确认']
    return ('minor' if r.get('tier') == 'technicality' else 'finding'), notes


def coverage(rec, repo, max_steps=14):
    """覆盖账：读了什么、摘了几条、几条审完。“没摘到 / 没审完”不等于“没问题”。"""
    meta, res = rec.get('meta') or {}, rec.get('results') or []
    docs = meta.get('docs') or []
    bundle, _ = docs_bundle(repo, cap=48000)
    steps = [sum(1 for t in (r.get('trace') or []) if 'tool' in t) for r in res]
    return {
        'doc_files_found': len(docs), 'doc_files_read': min(len(docs), 12),
        'doc_chars_read': len(bundle), 'doc_truncated': len(bundle) >= 48000 or len(docs) > 12,
        'promises_extracted': meta.get('n_before_cap', len(res)), 'promises_kept': len(res),
        'promises_over_cap': max(0, (meta.get('n_before_cap') or 0) - len(res)),
        'quotes_dropped_unverifiable': len(meta.get('dropped_unquotable') or []),
        'audited': sum(1 for r in res if r.get('final') and r.get('final') != 'advice'),
        'advice_skipped': sum(1 for r in res if r.get('final') == 'advice'),
        'no_verdict': sum(1 for r in res if not r.get('final')),
        'tool_budget_exhausted': sum(1 for n in steps if n >= max_steps),
        'code_files_indexed': len(repo.files),
    }


def audit_sample(root: Path, out_dir: Path):
    sid = root.name
    out_file = out_dir / f'{sid}.json'
    if out_file.exists():
        return sid, 'cached'
    t0 = time.time()
    repo = Repo(root)
    u0 = dict(USAGE)
    promises, meta = extract_promises(repo)
    docs_text, _ = docs_bundle(repo, cap=48000)
    results = []

    def one(p):
        try:
            if p.get('audience') in ('advice', 'developer_note'):
                return {'promise': p, 'final': 'advice', 'note': '建议或写给开发者的说明，不是对用户的保证，不审'}
            v, trace, raw = audit_promise(repo, p)
            if not isinstance(v, dict):
                v = None
            rec = {'promise': p, 'verdict': v, 'trace': trace}
            if v is None:
                rec['raw'] = raw
                return rec
            ev = check_evidence(repo, v.get('evidence'))
            rec['evidence_checked'] = ev
            rec['evidence_dropped'] = len(v.get('evidence') or []) - len(ev)
            if v.get('verdict') in ('broken', 'broken_conditional'):
                if not ev:
                    rec['final'] = 'no_valid_evidence'
                else:
                    r = refute(p, v, ev, docs_text)
                    rec['refute'] = r
                    rec['final'], rec['settle_notes'] = settle(r, repo, p, v, ev)
            else:
                rec['final'] = v.get('verdict')
            return rec
        except Exception as e:  # noqa
            return {'promise': p, 'error': repr(e), 'tb': traceback.format_exc()[-1500:]}

    with cf.ThreadPoolExecutor(4) as ex:
        results = list(ex.map(one, promises))
    rec = {'sample': sid, 'model': MODEL, 'endpoint': ENDPOINT, 'version': VERSION, 'n_files': len(repo.files),
           'meta': meta, 'results': results, 'seconds': round(time.time() - t0, 1),
           'usage_total_at_end': dict(USAGE), 'usage_total_at_start': u0}
    rec['coverage'] = coverage(rec, repo)
    out_file.write_text(json.dumps(rec, ensure_ascii=False, indent=1))
    return sid, f'{len(promises)} promises, {sum(1 for r in results if r.get("final") == "finding")} findings, {rec["seconds"]}s'


def rejudge_sample(root: Path, src: Path, out_dir: Path):
    """开发迭代用：沿用上一轮的承诺和审计员结论，只重跑“辩护+裁判”，并补跑上一轮没出结论的承诺。"""
    out_file = out_dir / f'{root.name}.json'
    if out_file.exists():
        return root.name, 'cached'
    rec = json.load(open(src / f'{root.name}.json'))
    repo = Repo(root)
    docs_text, _ = docs_bundle(repo, cap=48000)

    def one(r):
        p, v = r.get('promise') or {}, r.get('verdict')
        try:
            if r.get('final') == 'advice':
                return r
            if not isinstance(v, dict):
                v, trace, raw = audit_promise(repo, p)
                r = {'promise': p, 'verdict': v if isinstance(v, dict) else None, 'trace': trace, 'reaudited': True}
                if not isinstance(v, dict):
                    r['raw'] = raw
                    return r
                r['evidence_checked'] = check_evidence(repo, v.get('evidence'))
            ev = r.get('evidence_checked') or []
            if v.get('verdict') in ('broken', 'broken_conditional'):
                if not ev:
                    r['final'] = 'no_valid_evidence'
                else:
                    r['refute'] = refute(p, v, ev, docs_text)
                    r['final'], r['settle_notes'] = settle(r['refute'], repo, p, v, ev)
            else:
                r['final'] = v.get('verdict')
            return r
        except Exception as e:  # noqa
            return {**r, 'error': repr(e)}

    with cf.ThreadPoolExecutor(4) as ex:
        rec['results'] = list(ex.map(one, rec['results']))
    rec['version'] = VERSION + '-rejudge'
    rec['coverage'] = coverage(rec, repo)
    rec['rejudged_from'] = str(src)
    out_file.write_text(json.dumps(rec, ensure_ascii=False, indent=1))
    return root.name, f'{sum(1 for r in rec["results"] if r.get("final") == "finding")} findings'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--repos', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--only', nargs='*')
    ap.add_argument('--workers', type=int, default=6)
    ap.add_argument('--rejudge', help='上一轮结果目录：只重跑辩护和裁判（开发迭代用，不用于报数）')
    ap.add_argument('--any-name', action='store_true', help='审 --repos 下的所有子目录，不按样本编号筛')
    a = ap.parse_args()
    require_model()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    roots = sorted(p for p in Path(a.repos).iterdir() if p.is_dir() and not p.name.startswith('.')
                   and (a.any_name or re.match(r'[LHG]\d-(\d\d|ALT)', p.name)))
    if a.rejudge:
        roots = [r for r in roots if (Path(a.rejudge) / f'{r.name}.json').exists()]
    if a.only:
        roots = [r for r in roots if any(r.name.startswith(o) for o in a.only)]
    with cf.ThreadPoolExecutor(a.workers) as ex:
        jobs = [ex.submit(rejudge_sample, r, Path(a.rejudge), out) if a.rejudge else ex.submit(audit_sample, r, out) for r in roots]
        for fut in cf.as_completed(jobs):
            try:
                print(*fut.result(), flush=True)
            except Exception as e:  # noqa
                print('ERROR', repr(e), flush=True)


if __name__ == '__main__':
    main()
