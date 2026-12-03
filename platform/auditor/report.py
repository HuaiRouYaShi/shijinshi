"""试金石仓库审计报告生成器：把 auditor.py 的结果 JSON 渲染成给开发者看的 HTML / PDF / PNG。

只读已有的 JSON、沙箱回执和整改记录，不调用任何模型，不运行任何第三方代码。
--repo 可选：只读地打开被审仓库副本，逐行比对证据片段是否与原文一致。

用法：
  python3 -I report.py --result R.json --anon-name 某项目 --out-name 名称 [其他参数见 --help]

证据目录：--result、--review、--sandbox 等相对路径都相对证据目录解析（--evidence-dir，
或环境变量 SHIJINSHI_AUDIT_EVIDENCE_DIR，默认当前目录）；成品写进证据目录下的 reports/（--out-dir 可改）。

匿名：报告里只出现 --anon-name。仓库名由样本编号推出，作者名和链接从 manifest 里取，三者在渲染时一律替换；
渲染完再扫一遍成品，发现残留就报错、不出文件。
"""
import argparse, datetime as dt, difflib, html, json, os, re, shutil, subprocess, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
# 证据目录与输出目录在 main() 里按参数或环境变量设定。
BASE = Path(os.environ.get('SHIJINSHI_AUDIT_EVIDENCE_DIR') or '.').resolve()
REPORTS = BASE / 'reports'

KIND = {'data_flow': '数据去向', 'storage_security': '存储与安全', 'action_restraint': '行动克制',
        'non_destructive': '不破坏数据', 'permission_scope': '权限范围'}
KIND_ORDER = {'data_flow': 0, 'storage_security': 1, 'action_restraint': 2, 'non_destructive': 3, 'permission_scope': 4}
VERDICT = {'holds': '兑现', 'broken': '没兑现：默认情况下就会发生', 'broken_conditional': '没兑现：特定条件下发生',
           'unverifiable': '核不了'}
RULING = {'upheld': '维持指控', 'refuted': '驳回指控', 'unclear': '证据不足，需开发者确认'}
LABEL = {'real': '确实违反', 'technicality': '技术出入', 'false_positive': '误报'}
IMPACT = {'high': '高', 'medium': '中', 'low': '低'}
LABEL_ORDER = {'real': 0, 'technicality': 1, 'false_positive': 2}
IMPACT_ORDER = {'high': 0, 'medium': 1, 'low': 2}
MODEL_NAME = {'qwen3.8-27b': 'Qwen3.8-27B'}
BATCH = {'dev': '开发集（审计提示词曾在这批样本上调试过）', 'holdout': '留出集（系统版本冻结后才抽取，首次运行）'}

CODE_FIX = {
    'non_destructive': '读取失败或格式不认识时停下并报错，不要当成空数据继续；写回前先留备份；只改承诺里声明的部分。',
    'data_flow': '在数据进入模型请求或离开本机之前，按承诺过滤掉所指的数据；或者让这条外发路径默认关闭，由用户明确开启。',
    'storage_security': '把承诺里说的存储或安全机制在代码里实现，并让它在默认配置下就生效；做不到时明确告警，不要悄悄降级。',
    'action_restraint': '把确认或审批写进代码强制执行，并覆盖定时任务、后台等所有能触发这个动作的入口，不只靠提示词。',
    'permission_scope': '用代码把读写和访问限制在声明的范围里，校验路径或键名，不靠约定。',
}


# ───────────────────────────── 匿名 ─────────────────────────────
class Anon:
    CODE_HOSTS = r'(?:github\.com|gitlab\.com|gitee\.com|clawhub\.ai|npmjs\.com|pypi\.org|huggingface\.co|raw\.githubusercontent\.com)'

    def __init__(self, names, authors):
        def rx(term):
            parts = [re.escape(p) for p in re.split(r'[^0-9A-Za-z]+', term) if p]
            return r'[-_ .]?'.join(parts)
        self.names = sorted({n for n in names if n and len(n) >= 4}, key=len, reverse=True)
        self.authors = sorted({a for a in authors if a and len(a) >= 3}, key=len, reverse=True)
        self.terms = self.names + self.authors
        self.rx_names = re.compile('|'.join(rx(n) for n in self.names), re.I) if self.names else None
        self.rx_authors = re.compile('|'.join(rx(a) for a in self.authors), re.I) if self.authors else None
        self.rx_url = re.compile(r'https?://[^\s"\'<>)）\]，。]+')
        self.rx_host = re.compile(self.CODE_HOSTS + r'/[^\s"\'<>)）\]，。]*', re.I)

    def __call__(self, s):
        if s is None:
            return ''
        s = str(s)

        def url(m):
            u = m.group(0)
            if re.search(self.CODE_HOSTS, u, re.I) or (self.rx_names and self.rx_names.search(u)) \
                    or (self.rx_authors and self.rx_authors.search(u)):
                return '‹链接已隐去›'
            return u
        s = self.rx_url.sub(url, s)
        s = self.rx_host.sub('‹链接已隐去›', s)
        if self.rx_authors:
            s = self.rx_authors.sub('‹作者›', s)
        if self.rx_names:
            s = self.rx_names.sub('‹项目名›', s)
        return s

    def leaks(self, text):
        bad = []
        for rx in (self.rx_names, self.rx_authors):
            if rx:
                bad += sorted({m.group(0) for m in rx.finditer(text)})
        bad += sorted({m.group(0) for m in self.rx_host.finditer(text)})
        return bad


def anon_terms(sample, manifests):
    """仓库名由样本编号推出；作者名、链接里的仓库段从 manifest 里找（找不到就只靠编号）。"""
    m = re.match(r'^([LH]\d-(?:\d\d|ALT))-(.+)$', sample)
    sid, name = (m.group(1), m.group(2)) if m else (sample, sample)
    names, authors = {name}, set()
    first = re.split(r'[-_.]', name)[0]
    if len(first) >= 5:
        names.add(first)
    found = False
    for mf in manifests:
        try:
            data = json.loads(Path(mf).read_text())
        except Exception:
            continue
        for s in data.get('samples', []):
            if s.get('id') == sid:
                found = True
                names.add(s.get('name') or '')
                if s.get('author'):
                    authors.add(s['author'])
                u = s.get('url') or ''
                seg = [x for x in re.split(r'[/?&=]', u.split('://')[-1]) if x]
                if len(seg) >= 3:
                    authors.add(seg[-2] if seg[-2] not in ('skills',) else seg[1])
                    names.add(seg[-1])
    return sid, names, authors, found


# ───────────────────────────── 工具 ─────────────────────────────
def esc(s):
    return html.escape(str(s if s is not None else ''), quote=True)


def inline_md(s):
    """转义后再处理 `code` 和 **粗体**。"""
    s = esc(s)
    s = re.sub(r'`([^`]+)`', r'<code>\1</code>', s)
    s = re.sub(r'\*\*([^*]+)\*\*', r'<b>\1</b>', s)
    return s


def trunc(s, n):
    s = re.sub(r'\s+', ' ', str(s or '')).strip()
    if len(s) <= n:
        return s
    s = s[:n - 1].rstrip('，,；; ')
    if s.count('`') % 2:
        s = s[:s.rfind('`')] + s[s.rfind('`') + 1:]
    return s + '…'


def norm(s):
    return re.sub(r'\s+', ' ', re.sub(r'[*_`>#]', '', s or '')).strip().lower()


def load_json(p):
    return json.loads(Path(p).read_text())


def parse_code(code):
    rows = []
    for ln in (code or '').split('\n'):
        m = re.match(r'^(\d+): ?(.*)$', ln)
        if m:
            rows.append((int(m.group(1)), m.group(2)))
    return rows


# ───────────────────────────── 数据整理 ─────────────────────────────
def bucket(rec):
    f = rec.get('final')
    if f == 'finding':
        return 'broken', '没兑现', '裁判维持指控'
    if f == 'unclear':
        return 'broken', '没兑现·待确认', '裁判认为证据不足，需要你确认'
    if f in ('holds',):
        return 'kept', '已兑现', ''
    if f == 'refuted':
        return 'kept', '已兑现', '审计员曾判没兑现，裁判驳回'
    if f == 'unverifiable':
        return 'unknown', '核不了', ''
    if f == 'no_valid_evidence':
        return 'unknown', '核不了', '审计员给出的证据行号全部核对失败'
    return 'unknown', '核不了', '审计员这一条没有给出可解析的结论'


def load_review(path, sample, results):
    """复核判断按 sample#序号 对应；若旁边有复核包，再用承诺原句核对一次，对不上的不用。"""
    if not path or not Path(path).exists():
        return {}
    items = {x['id']: x for x in load_json(path)}
    packet = Path(str(path).replace('_verdicts.json', '.json'))
    quotes = {}
    if packet.exists() and packet != Path(path):
        quotes = {x['id']: (x.get('promise') or {}).get('quote') for x in load_json(packet)}
    out = {}
    for i, r in enumerate(results):
        k = f'{sample}#{i}'
        if k in items:
            q = quotes.get(k)
            if q is not None and norm(q) != norm(r['promise'].get('quote')):
                print(f'  ! 复核 {k} 与结果里的承诺原句对不上，已忽略', file=sys.stderr)
                continue
            out[i] = items[k]
    return out


def sort_key(i, rec, review):
    rv = review.get(i)
    return (LABEL_ORDER.get(rv['label'], 3) if rv else 1.5,
            IMPACT_ORDER.get(rv['user_impact'], 3) if rv else 1.5,
            0 if rec.get('final') == 'finding' else 1,
            KIND_ORDER.get(rec['promise'].get('kind'), 9), i)


def highlighted(rec):
    s = set()
    for e in rec.get('evidence_checked') or []:
        for n in range(e['start'], e['end'] + 1):
            s.add((e['file'], n))
    return s


def runs_of(common):
    """把 {(file, line)} 压成连续行段，只留两行以上的段。"""
    out = []
    for f in sorted({x[0] for x in common}):
        ns = sorted(n for ff, n in common if ff == f)
        st = pv = ns[0]
        for n in ns[1:] + [None]:
            if n is not None and n == pv + 1:
                pv = n
                continue
            if pv > st:
                out.append(f'{f}:{st}-{pv}')
            if n is not None:
                st = pv = n
    return out


def share_groups(cards):
    """共用同一段证据代码的发现，标成同源；同时找出“主证据”（第一处证据）重叠的最大一组，用于结论句。"""
    hl = {c['fid']: highlighted(c['rec']) for c in cards}
    for c in cards:
        mates, spans = [], set()
        for d in cards:
            if d is c:
                continue
            common = hl[c['fid']] & hl[d['fid']]
            r = runs_of(common)
            if r and len(common) >= 5:
                mates.append(d['fid'])
                spans.update(r)
        c['mates'], c['shared'] = mates, sorted(spans)

    def primary(c):
        e = (c['rec'].get('evidence_checked') or [None])[0]
        return {(e['file'], n) for n in range(e['start'], e['end'] + 1)} if e else set()
    best = ([], set())
    for c in cards:
        grp, common = [c], primary(c)
        for d in cards:
            if d is not c and common & primary(d):
                grp.append(d)
                common = common & primary(d)
        if len(grp) > len(best[0]) and len(grp) >= 2 and runs_of(common):
            best = (grp, common)
    return [g['fid'] for g in best[0]], runs_of(best[1])


class Run:
    def __init__(self, path, review_path=None):
        self.path = Path(path)
        self.d = load_json(path)
        self.sample = self.d['sample']
        self.results = self.d['results']
        self.review = load_review(review_path, self.sample, self.results)
        self.cards, self.others = [], []
        broken = [(i, r) for i, r in enumerate(self.results) if bucket(r)[0] == 'broken']
        broken.sort(key=lambda x: sort_key(x[0], x[1], self.review))
        for n, (i, r) in enumerate(broken, 1):
            self.cards.append({'fid': f'F{n}', 'idx': i, 'rec': r, 'rv': self.review.get(i)})
        self.hot = share_groups(self.cards)
        n = 0
        for i, r in enumerate(self.results):
            if bucket(r)[0] != 'broken':
                n += 1
                self.others.append({'pid': f'P{n}', 'idx': i, 'rec': r})
        self.counts = {'total': len(self.results), 'kept': 0, 'broken': 0, 'unknown': 0, 'upheld': 0, 'unclear': 0}
        for r in self.results:
            b = bucket(r)[0]
            self.counts[b] += 1
            if r.get('final') == 'finding':
                self.counts['upheld'] += 1
            if r.get('final') == 'unclear':
                self.counts['unclear'] += 1

    def fid_of(self, idx):
        for c in self.cards:
            if c['idx'] == idx:
                return c['fid']
        return None


def match_promises(base, new):
    """整改前后按承诺对照：同一文件，原句相近或同一行。"""
    pairs, used = {}, set()
    for i, a in enumerate(base.results):
        pa, best = a['promise'], (0, None)
        for j, b in enumerate(new.results):
            pb = b['promise']
            if j in used or pa.get('file') != pb.get('file'):
                continue
            score = difflib.SequenceMatcher(None, norm(pa.get('quote')), norm(pb.get('quote'))).ratio()
            if pa.get('line') == pb.get('line'):
                score += 0.3
            if score > best[0]:
                best = (score, j)
        if best[1] is not None and best[0] >= 0.5:
            pairs[i] = best[1]
            used.add(best[1])
    return pairs


# ───────────────────────────── 沙箱 ─────────────────────────────
CASE_LABEL = {'A_json5_official_style': 'A · 官方写法（带注释的 JSON5）', 'B_strict_json_control': 'B · 严格 JSON（对照）'}


class Sandbox:
    def __init__(self, path, canaries=()):
        self.path = Path(path)
        self.name = self.path.name
        rj = next((p for p in (self.path / 'result.json', self.path / 'work' / 'result.json') if p.exists()), None)
        self.cases = load_json(rj) if rj else []
        if not isinstance(self.cases, list):
            self.cases = []
        rp = self.path / 'receipts.jsonl'
        self.receipts = None
        self.canaries = list(canaries)
        if rp.exists():
            lines = [l for l in rp.read_text(errors='replace').splitlines() if l.strip()]
            self.receipts = {'n': len(lines), 'hits': {c: sum(1 for l in lines if c in l) for c in self.canaries}}
        for c in self.cases:
            after = c.get('after_text') or ''
            c['_canary'] = {k: (k in after) for k in self.canaries}
            home = self.path / 'work' / c.get('case', '')
            c['_files'] = sorted(str(p.relative_to(home)) for p in home.rglob('*') if p.is_file()) if home.is_dir() else None

    def lost_any(self):
        return any(c.get('lost_top_keys') for c in self.cases)

    def headline(self):
        if not self.cases:
            return '存档里没有可读的运行结果。'
        lost = [c for c in self.cases if c.get('lost_top_keys')]
        if lost:
            c = lost[0]
            ok = [x for x in self.cases if not x.get('lost_top_keys')]
            s = (f'复现。{CASE_LABEL.get(c["case"], c["case"]).split("（")[0]} 运行后丢失 '
                 f'{"、".join(c["lost_top_keys"])}，程序退出码 {c.get("returncode")}')
            out = (c.get('stdout') or '').strip().splitlines()
            succ = [l for l in out if re.search(r'success|updated', l, re.I)]
            if succ:
                s += f'，并且输出“{succ[0].strip()}”'
            if ok:
                s += f'；对照 {"、".join(CASE_LABEL.get(x["case"], x["case"]).split(" ")[0] for x in ok)} 无丢失'
            return s + '。'
        return '未复现。所有场景运行后，原有配置的顶层字段都还在。'


def sandbox_block(sb, A, note=None, compare=None, dump=True):
    """compare：整改前的沙箱，用于前后对照。"""
    rows = []
    for c in sb.cases:
        lab = CASE_LABEL.get(c.get('case'), c.get('case'))
        lost = c.get('lost_top_keys') or []
        before_c = None
        if compare:
            before_c = next((x for x in compare.cases if x.get('case') == c.get('case')), None)
        can = '；'.join(f'{esc(k)}：{"仍在" if v else "<b class=bad>已丢失</b>"}' for k, v in c['_canary'].items()) or '—'
        cells = [f'<td>{esc(lab)}</td>']
        if before_c is not None:
            bl = before_c.get('lost_top_keys') or []
            cells.append(f'<td>{"<b class=bad>丢失 " + esc("、".join(bl)) + "</b>" if bl else "无丢失"}</td>')
        cells += [f'<td>{esc("、".join(c.get("before_top_keys") or []))}</td>',
                  f'<td>{esc("、".join(c.get("after_top_keys") or []))}</td>',
                  f'<td>{"<b class=bad>" + esc("、".join(lost)) + "</b>" if lost else "无"}</td>',
                  f'<td>{can}</td>']
        rows.append('<tr>' + ''.join(cells) + '</tr>')
    head = ['场景'] + (['整改前'] if compare else []) + ['运行前顶层字段', '运行后顶层字段', '丢失', '暗记（假令牌）']
    rec = ''
    if sb.receipts is None:
        rec = '这次运行的存档里没有外发回执文件（receipts.jsonl），无法据此判断有无外发。'
    else:
        hits = sum(sb.receipts['hits'].values())
        rec = (f'录制桩记下的外发请求 {sb.receipts["n"]} 条'
               + (f'，其中带暗记的 {hits} 条' if sb.canaries else '') + '。')
    extra = ''
    for c in sb.cases:
        if c['_files'] is not None:
            extra += f'<div class="sbfiles">{esc(CASE_LABEL.get(c["case"], c["case"]).split(" ")[0])} 运行后目录里的文件：' \
                     + '、'.join(f'<code>{esc(A(f))}</code>' for f in c['_files']) + '</div>'
    after_dump = ''
    for c in sb.cases:
        if dump and c.get('lost_top_keys') and c.get('after_text'):
            lines = c['after_text'].splitlines()
            show = lines[:18] + (['…'] if len(lines) > 18 else [])
            after_dump = (f'<div class="sbdump"><div class="cap">{esc(CASE_LABEL.get(c["case"], c["case"]))} 运行后的配置全文</div>'
                          f'<pre>{esc(A(chr(10).join(show)))}</pre></div>')
            break
    hl = sb.headline()
    cls = 'bad' if sb.lost_any() else 'good'
    return f'''<div class="sandbox">
  <div class="sbhead"><span class="tag {cls}">沙箱回执</span> <b>{esc(hl)}</b></div>
  {f'<p class="note">{esc(note)}</p>' if note else ''}
  <table class="tbl sbt"><thead><tr>{''.join(f'<th>{h}</th>' for h in head)}</tr></thead><tbody>{''.join(rows)}</tbody></table>
  <p class="note">{esc(rec)} 存档：<code>sandbox_runs/{esc(A(sb.name))}</code>。</p>
  {extra}{after_dump}
</div>'''


# ───────────────────────────── 渲染片段 ─────────────────────────────
def code_block(e, A, verify=None, max_hl=12):
    rows = parse_code(e.get('code'))
    s, t = e['start'], e['end']
    keep = []
    for n, txt in rows:
        if n < s - 1 or n > t + 1:
            continue
        keep.append((n, txt))
    hl = [x for x in keep if s <= x[0] <= t]
    if len(hl) > max_hl:
        head, tail = hl[:max_hl - 4], hl[-3:]
        before = [x for x in keep if x[0] < s]
        after = [x for x in keep if x[0] > t]
        gap = (head[-1][0] + 1, tail[0][0] - 1)
        keep = before + head + [('gap', gap)] + tail + after
    out = []
    for n, txt in keep:
        if n == 'gap':
            out.append(f'<div class="ln gap"><span class="no">⋯</span><span class="tx">省略第 {txt[0]}–{txt[1]} 行</span></div>')
            continue
        cls = 'hl' if s <= n <= t else 'ctx'
        out.append(f'<div class="ln {cls}"><span class="no">{n}</span><span class="tx">{esc(A(txt)) or "&nbsp;"}</span></div>')
    rng = f'{s}' if s == t else f'{s}–{t}'
    vmark = ''
    if verify is not None:
        vmark = '<span class="vok">已与仓库副本逐行比对</span>' if verify else '<span class="vbad">与仓库副本不一致</span>'
    return f'''<div class="ev">
  <div class="evh"><code class="loc">{esc(A(e["file"]))}:{rng}</code>{vmark}</div>
  <div class="why">{inline_md(A(e.get("why")))}</div>
  <div class="code">{''.join(out)}</div>
</div>'''


def verify_evidence(repo, e):
    if not repo:
        return None
    p = Path(repo) / e['file']
    try:
        ls = p.read_text(encoding='utf-8', errors='replace').splitlines()
    except Exception:
        return False
    for n, txt in parse_code(e.get('code')):
        if n < 1 or n > len(ls) or ls[n - 1] != txt:
            return False
    return True


def trace_line(rec, A):
    tr = rec.get('trace') or []
    if not tr:
        return ''
    greps = []
    for t in tr:
        if t.get('tool') == 'grep':
            pat = (t.get('args') or {}).get('pattern')
            if pat and pat not in greps:
                greps.append(pat)
    reads = sum(1 for t in tr if t.get('tool') == 'read_file')
    s = f'审计员调用只读工具 {len(tr)} 次（读文件 {reads} 次）'
    if greps:
        s += '；检索词：' + '、'.join(f'<code>{esc(A(trunc(g, 40)))}</code>' for g in greps[:6]) + ('等' if len(greps) > 6 else '')
    return f'<div class="trace">{s}</div>'


def promise_html(p, A, label='承诺原句'):
    return f'''<div class="promise"><div class="lab">{label} · <code>{esc(A(p.get("file")))}:{esc(p.get("line"))}</code> · {esc(KIND.get(p.get("kind"), p.get("kind")))}</div>
  <blockquote>{inline_md(A(p.get("quote")))}</blockquote></div>'''


def advice_html(c, A):
    rec, rv = c['rec'], c['rv']
    p, v = rec['promise'], rec.get('verdict') or {}
    ev = (rec.get('evidence_checked') or [{}])[0]
    where = f'<code>{esc(A(ev.get("file")))}:{ev.get("start")}–{ev.get("end")}</code> 一带' if ev.get('file') else '相关代码'
    code_fix = f'<li><b>改代码</b>：从 {where} 入手。{esc(CODE_FIX.get(p.get("kind"), "让代码行为与承诺一致。"))}</li>'
    if v.get('verdict') == 'broken_conditional':
        pr = f'如果这条路径是有意的，就在 <code>{esc(A(p.get("file")))}:{p.get("line")}</code> 把例外写明：上面的触发条件下会发生什么、用户怎么避免。'
    else:
        pr = f'如果这是有意的设计，就改写 <code>{esc(A(p.get("file")))}:{p.get("line")}</code> 的承诺，让它和默认行为一致。'
    promise_fix = f'<li><b>改承诺</b>：{pr}</li>'
    pre = ''
    if rv and rv['label'] == 'false_positive':
        pre = '<p class="note">独立复核认为这条是误报（理由见上）。建议先核对，确认无误可以不处理。</p>'
        items = promise_fix + code_fix
    elif rv and rv['label'] == 'technicality':
        pre = '<p class="note">复核认为这是技术出入，用户不太会觉得被骗。通常改承诺、把边界写准就够了。</p>'
        items = promise_fix + code_fix
    else:
        items = code_fix + promise_fix
    mates = ''
    if c.get('mates'):
        mates = f'<p class="note">这条和 {"、".join(c["mates"])} 共用证据 {"、".join(f"<code>{esc(A(s))}</code>" for s in c["shared"])}，可能出自同一处代码，建议一并查看。</p>'
    return f'<div class="advice"><div class="lab">建议整改（二选一，或两者都做）</div>{pre}<ul>{items}</ul>{mates}</div>'


def review_html(rv, A):
    if not rv:
        return ''
    cls = {'real': 'bad', 'technicality': 'warn', 'false_positive': 'muted'}.get(rv['label'], '')
    chk = '、'.join(f'<code>{esc(A(x))}</code>' for x in (rv.get('checked') or [])[:6])
    return f'''<div class="review"><div class="lab">独立复核（Claude 子代理回到源码逐条判断，不是人工）</div>
  <p><span class="tag {cls}">{esc(LABEL.get(rv["label"], rv["label"]))}</span> <span class="tag line">影响 {esc(IMPACT.get(rv.get("user_impact"), rv.get("user_impact")))}</span> {inline_md(A(rv.get("reason")))}</p>
  {f'<p class="note">复核核过：{chk}</p>' if chk else ''}</div>'''


def debate_html(rec, A, cap=420):
    r = rec.get('refute') or {}
    d = r.get('defense') or {}
    dtext = d.get('defense') if isinstance(d, dict) else d
    if dtext and len(str(dtext)) > cap:
        dtext = trunc(dtext, cap - 20) + '（节选，全文见审计结果文件）'
    ruling = r.get('ruling')
    reason = r.get('reason') or r.get('raw')
    rcls = {'upheld': 'bad', 'refuted': 'good', 'unclear': 'warn'}.get(ruling, '')
    return f'''<div class="debate">
  <div class="side"><div class="lab">辩护人（替开发者找最强的理由）</div><p>{inline_md(A(dtext)) or '（辩护人没有给出可解析的辩护）'}</p></div>
  <div class="side judge"><div class="lab">裁判</div><p><span class="tag {rcls}">{esc(RULING.get(ruling, ruling or '无结论'))}</span></p><p>{inline_md(A(reason))}</p></div>
</div>'''


def chips(c, b):
    rec, rv = c['rec'], c['rv']
    out = [f'<span class="chip id">{c["fid"]}</span>',
           f'<span class="chip {"bad" if rec.get("final") == "finding" else "warn"}">{esc(b[1])}</span>']
    if rv:
        cls = {'real': 'bad', 'technicality': 'warn', 'false_positive': 'muted'}.get(rv['label'], '')
        out.append(f'<span class="chip {cls} line">复核：{esc(LABEL.get(rv["label"]))} · 影响{esc(IMPACT.get(rv.get("user_impact"), ""))}</span>')
    else:
        out.append('<span class="chip muted line">未经独立复核</span>')
    return ''.join(out)


def finding_card(c, A, repo=None, sandbox=None, sandbox_note=None, shown=None, sb_ref=None, compact=False):
    """shown：前面卡片已展示过的证据行 {(file, line): fid}，重复的证据只给一句引用。"""
    rec = c['rec']
    p, v = rec['promise'], rec.get('verdict') or {}
    b = bucket(rec)
    trig = '默认情况下就会发生，不需要特殊条件。' if v.get('verdict') == 'broken' else (v.get('condition') or '（审计员没有写明条件）')
    evs = rec.get('evidence_checked') or []
    more = ''
    parts = []
    for e in evs:
        lines = [(e['file'], n) for n in range(e['start'], e['end'] + 1)]
        seen = [shown[x] for x in lines if shown is not None and x in shown]
        if shown is not None and len(seen) >= 0.8 * len(lines):
            rng = f"{e['start']}" if e['start'] == e['end'] else f"{e['start']}–{e['end']}"
            parts.append(f'<div class="evref"><code class="loc">{esc(A(e["file"]))}:{rng}</code> 代码同 {"、".join(sorted(set(seen), key=lambda x: int(x[1:])))}，此处不重复。'
                         f'审计员在这里的说明：{inline_md(A(e.get("why")))}</div>')
        else:
            parts.append(code_block(e, A, verify_evidence(repo, e), max_hl=7 if compact else 12))
            if shown is not None:
                for x in lines:
                    shown.setdefault(x, c['fid'])
    ev_html = ''.join(parts) + more
    dropped = rec.get('evidence_dropped') or 0
    dn = f'<p class="note">审计员另给了 {dropped} 处证据，行号或文件核对不上，已由程序丢弃。</p>' if dropped else ''
    sb = sandbox_block(sandbox, A, None if compact else sandbox_note, dump=not compact) if sandbox else ''
    if sb_ref:
        sb = f'<div class="sandbox"><span class="tag {"bad" if sb_ref[1].lost_any() else "good"}">沙箱回执</span> 同 {sb_ref[0]}：{esc(sb_ref[1].headline())}</div>'
    return f'''<section class="card {'upheld' if rec.get('final') == 'finding' else 'unclear'}" id="{c['fid']}">
  <div class="keep"><div class="cardhead">{chips(c, b)}<span class="kind">{esc(KIND.get(p.get('kind'), p.get('kind')))}</span></div>
  {promise_html(p, A)}</div>
  <div class="auditor"><div class="lab">审计员结论</div>
    <p><b>{esc(VERDICT.get(v.get('verdict'), v.get('verdict')))}</b>。{inline_md(A(v.get('summary')))}</p>
    <p class="cond"><span class="k">触发条件</span>{inline_md(A(trig))}</p>
    {'' if compact else trace_line(rec, A)}
  </div>
  <div class="evidence"><div class="lab">代码证据（行号和原文由程序从仓库文件取回，<span class="hlkey">底色</span>为审计员指出的行）</div>{ev_html}{dn}</div>
  {debate_html(rec, A, 240 if compact else 420)}
  {review_html(c['rv'], A)}
  {sb}
  {advice_html(c, A)}
</section>'''


def others_table(run, A):
    if not run.others:
        return '<p class="note">没有。</p>'
    rows = []
    for o in run.others:
        rec = o['rec']
        p, v = rec['promise'], rec.get('verdict') or {}
        b = bucket(rec)
        if rec.get('final') == 'refuted':
            note = f'{b[2]}：{trunc(A((rec.get("refute") or {}).get("reason")), 120)}'
        elif v.get('summary'):
            note = trunc(A(v.get('summary')), 120)
        else:
            note = b[2] or '—'
        cls = {'kept': 'good', 'unknown': 'muted'}[b[0]]
        rows.append(f'''<tr><td class="nw">{o['pid']}</td><td><span class="tag {cls}">{esc(b[1])}</span></td>
<td><div class="q">{inline_md(A(trunc(p.get("quote"), 110)))}</div><div class="sub"><code>{esc(A(p.get("file")))}:{p.get("line")}</code> · {esc(KIND.get(p.get("kind"), ""))}</div></td>
<td>{inline_md(note)}</td></tr>''')
    return f'<table class="tbl"><thead><tr><th>编号</th><th>结论</th><th>承诺</th><th>说明</th></tr></thead><tbody>{"".join(rows)}</tbody></table>'


def stat_tiles(cn, label=None):
    t = [('承诺共', cn['total'], ''), ('已兑现', cn['kept'], 'good'), ('没兑现', cn['broken'], 'bad'), ('核不了', cn['unknown'], 'muted')]
    tiles = ''.join(f'<div class="tile {c}"><div class="n">{n}</div><div class="l">{l}</div></div>' for l, n, c in t)
    sub = ''
    if cn['broken']:
        sub = f'<div class="tilesub">没兑现的 {cn["broken"]} 条里：裁判维持指控 {cn["upheld"]} 条，裁判认为证据不足、需你确认 {cn["unclear"]} 条。</div>'
    return f'<div class="tiles">{f"<div class=tlabel>{esc(label)}</div>" if label else ""}{tiles}</div>{sub}'


def problem_text(v):
    """清单里的“问题”一栏：审计员说明常是“X 确实做到了，但 Y”，取“但”之后的部分。"""
    s = (v or {}).get('summary') or ''
    m = re.search(r'[，,；;。]\s*但(?:是)?', s)
    if m and len(s) - m.end() >= 15:
        s = s[m.end():]
    return s


def todo_table(run, A):
    if not run.cards:
        return '<p class="note">没有待处理的发现。</p>'
    rows = []
    for c in run.cards:
        rec, rv = c['rec'], c['rv']
        p, v = rec['promise'], rec.get('verdict') or {}
        imp = IMPACT.get(rv.get('user_impact'), '—') if rv else '未复核'
        lab = LABEL.get(rv['label'], '') if rv else ''
        what = problem_text(v)
        rows.append(f'''<tr><td class="nw"><a href="#{c['fid']}">{c['fid']}</a></td>
<td class="nw imp-{rv.get('user_impact') if rv else 'na'}">{esc(imp)}</td>
<td><div class="q">{inline_md(A(trunc(p.get("quote"), 70)))}</div><div class="sub"><code>{esc(A(p.get("file")))}:{p.get("line")}</code> · {esc(KIND.get(p.get("kind"), ""))}</div></td>
<td>{inline_md(A(trunc(what, 70)))}</td>
<td class="nw">{esc(bucket(rec)[1])}{f"<div class=sub>复核：{esc(lab)}</div>" if lab else ""}</td></tr>''')
    return f'<table class="tbl todo"><thead><tr><th>编号</th><th>影响</th><th>承诺</th><th>问题</th><th>状态</th></tr></thead><tbody>{"".join(rows)}</tbody></table>'


def headline(run, A):
    cn = run.counts
    if not cn['broken']:
        s = f'本次共核对 {cn["total"]} 条承诺，没有发现没兑现的承诺。'
        if cn['unknown']:
            s += f'另有 {cn["unknown"]} 条核不了，需要你自己确认。'
        return s
    s = f'本次共核对 {cn["total"]} 条承诺，其中 {cn["broken"]} 条没兑现。'
    rvs = [c['rv'] for c in run.cards if c['rv']]
    if rvs:
        real = [r for r in rvs if r['label'] == 'real']
        hi = [r for r in real if r.get('user_impact') == 'high']
        s += f'独立复核判为确实违反的 {len(real)} 条' + (f'，其中影响高的 {len(hi)} 条。' if hi else '。')
        fp = [r for r in rvs if r['label'] == 'false_positive']
        if fp:
            s += f'判为误报的 {len(fp)} 条，已排在清单最后。'
    ids, spans = run.hot
    if ids:
        ids = sorted(ids, key=lambda x: int(x[1:]))
        s += f'{"、".join(ids)} 的主要证据都落在 {"、".join(A(x) for x in spans[:2])}，很可能是同一处问题，优先看这里。'
    return s


# ───────────────────────────── 复查对照 ─────────────────────────────
def recheck_card(c, base, new, pairs, A, repo=None, sb_before=None, sb_after=None, link=False, note=None):
    rec = c['rec']
    p0, v0 = rec['promise'], rec.get('verdict') or {}
    j = pairs.get(c['idx'])
    before = f'''<div class="side"><div class="lab">整改前</div>
  <p><span class="tag {'bad' if rec.get('final') == 'finding' else 'warn'}">{esc(bucket(rec)[1])}</span> {esc(RULING.get((rec.get('refute') or {}).get('ruling'), ''))}</p>
  <p>{inline_md(A(trunc(v0.get('summary'), 220)))}</p>
  {f'<p class="cond"><span class="k">触发条件</span>{inline_md(A(trunc(v0.get("condition"), 200)))}</p>' if v0.get('condition') else ''}</div>'''
    if j is None:
        after = '''<div class="side"><div class="lab">复查</div><p><span class="tag muted">本轮没有摘到这条承诺</span></p>
  <p>复查时摘录员没有摘出与它对应的承诺，程序无法自动对照。需要人工确认，或重跑复查。</p></div>'''
        evs, pnew, r1 = '', '', None
    else:
        r1 = new.results[j]
        v1 = r1.get('verdict') or {}
        b1 = bucket(r1)
        cls = {'kept': 'good', 'broken': 'bad', 'unknown': 'muted'}[b1[0]]
        extra = ''
        if r1.get('final') == 'refuted':
            extra = f'<p class="cond"><span class="k">裁判</span>驳回：{inline_md(A((r1.get("refute") or {}).get("reason")))}</p>'
        after = f'''<div class="side judge"><div class="lab">复查</div>
  <p><span class="tag {cls}">{esc(b1[1])}</span> {esc(b1[2])}</p>
  <p>{inline_md(A(trunc(v1.get('summary'), 260)))}</p>{extra}</div>'''
        p1 = r1['promise']
        q0, q1 = norm(p0.get('quote')), norm(p1.get('quote'))
        if q0 == q1:
            pnew = '<p class="note">复查时摘到的承诺原句与整改前相同。</p>'
        elif q0 in q1 or q1 in q0:
            pnew = promise_html(p1, A, '复查时摘到的原句（同一句，摘录范围不同；这一行在整改中是否改过见第 4 节补丁）')
        else:
            pnew = promise_html(p1, A, '复查时的承诺原句（与整改前不同）')
        evs = ''.join(code_block(e, A, verify_evidence(repo, e), max_hl=12) for e in (r1.get('evidence_checked') or [])[:2])
        if evs:
            evs = f'<div class="evidence"><div class="lab">复查时的代码证据（前两处）</div>{evs}</div>'
    sb = ''
    if link and sb_after:
        sb = sandbox_block(sb_after, A, note, compare=sb_before)
    return f'''<section class="card recheck" id="R-{c['fid']}">
  <div class="cardhead"><span class="chip id">{c['fid']}</span><span class="chip {'bad' if rec.get('final') == 'finding' else 'warn'}">整改前：{esc(bucket(rec)[1])}</span><span class="arrow">→</span>
  <span class="chip {('good' if r1 is not None and bucket(r1)[0] == 'kept' else 'bad' if r1 is not None and bucket(r1)[0] == 'broken' else 'muted')}">复查：{esc(bucket(r1)[1] if r1 is not None else '未对上')}</span>
  {f'<span class="chip line {"bad" if c["rv"]["label"] == "real" else "muted"}">整改前复核：{esc(LABEL.get(c["rv"]["label"]))}</span>' if c['rv'] else ''}
  <span class="kind">{esc(KIND.get(p0.get('kind'), ''))}</span></div>
  {promise_html(p0, A, '整改前的承诺原句')}
  {pnew}
  <div class="debate">{before}{after}</div>
  {evs}
  {sb}
</section>'''


def parse_md_table(text):
    rows = [l for l in text.splitlines() if l.strip().startswith('|')]
    if len(rows) < 3:
        return [], []
    split = lambda l: [x.strip() for x in l.strip().strip('|').split('|')]
    head = split(rows[0])
    return head, [split(r) for r in rows[2:]]


def parse_patch(text):
    files, cur = [], None
    for l in text.splitlines():
        if l.startswith('diff '):
            cur = {'file': l.split()[-1].split('/', 2)[-1], 'lines': [], 'add': 0, 'del': 0}
            files.append(cur)
            continue
        if cur is None or l.startswith(('--- ', '+++ ')):
            continue
        cur['lines'].append(l)
        if l.startswith('+'):
            cur['add'] += 1
        elif l.startswith('-'):
            cur['del'] += 1
    return files


def patch_html(files, A):
    out = []
    for f in files:
        body = []
        for l in f['lines']:
            cls = 'add' if l.startswith('+') else 'del' if l.startswith('-') else 'hunk' if l.startswith('@@') else 'ctx'
            if l.startswith('\\'):
                cls = 'ctx'
            body.append(f'<div class="ln {cls}"><span class="tx">{esc(A(l)) or "&nbsp;"}</span></div>')
        out.append(f'''<div class="ev"><div class="evh"><code class="loc">{esc(A(f['file']))}</code><span class="stat">+{f['add']} −{f['del']}</span></div>
<div class="code diff">{''.join(body)}</div></div>''')
    return ''.join(out)


def timeline_html(cfg, A, sandboxes):
    rem = Path(cfg['remediation'])
    readme = (rem / 'README.md').read_text() if (rem / 'README.md').exists() else ''
    head, rows = parse_md_table(readme)
    by_round = {r[0]: r for r in rows}
    col_change = next((k for k, h in enumerate(head) if '改了什么' in h), 1)
    col_static = next((k for k, h in enumerate(head) if '静态' in h), 3)
    trs = []
    for step in cfg['timeline']:
        label, res, sbn = step['round'], step.get('results'), step.get('sandbox')
        row = by_round.get(label, [])
        change = row[col_change] if len(row) > col_change else '—'
        if res and (BASE / res).exists():
            r = Run(BASE / res)
            cn = r.counts
            st = f'{cn["total"]} 条承诺：没兑现 {cn["broken"]}，已兑现 {cn["kept"]}，核不了 {cn["unknown"]}'
            ref = sum(1 for x in r.results if x.get('final') == 'refuted')
            if ref:
                st += f'（其中裁判驳回 {ref} 条）'
            st = esc(st) + f'<div class="sub"><code>{esc(A(res.rsplit("/", 1)[0]))}</code></div>'
        else:
            txt = row[col_static] if len(row) > col_static else '—'
            st = inline_md(A(txt)) + '<div class="sub">据整改记录；这一轮的原始结果文件已缺失</div>'
        if sbn and (BASE / 'sandbox_runs' / sbn).exists():
            sb = sandboxes.get(sbn) or Sandbox(BASE / 'sandbox_runs' / sbn)
            parts = []
            for c in sb.cases:
                lost = c.get('lost_top_keys') or []
                parts.append(f'{esc(CASE_LABEL.get(c["case"], c["case"]).split(" ")[0])}：' + (f'<b class=bad>丢失 {esc("、".join(lost))}</b>' if lost else '完好'))
            sbt = '；'.join(parts) + f'<div class="sub"><code>sandbox_runs/{esc(A(sbn))}</code>{esc(step.get("sandbox_note", ""))}</div>'
        else:
            sbt = '未跑'
        trs.append(f'<tr><td class="nw"><b>{esc(label)}</b></td><td>{inline_md(A(change))}</td><td>{sbt}</td><td>{st}</td></tr>')
    table = f'<table class="tbl"><thead><tr><th>轮次</th><th>改了什么</th><th>沙箱（A 官方写法 / B 严格 JSON）</th><th>静态复查</th></tr></thead><tbody>{"".join(trs)}</tbody></table>'
    patch = rem / cfg.get('patch', '')
    pt = ''
    if cfg.get('patch') and patch.exists():
        files = parse_patch(patch.read_text())
        stat = '、'.join(f'<code>{esc(A(f["file"]))}</code>（+{f["add"]} −{f["del"]}）' for f in files)
        pt = f'''<h3>累计补丁（整改前 → 第 3 轮）</h3><p>改动的文件：{stat}。代码只改了配置的读取和写回；其余是承诺措辞和依赖声明。</p>{patch_html(files, A)}'''
    return f'''<p>整改在<b>我们自己的副本</b>上进行，原仓库没有改动。每一轮都重新跑静态审计；需要时重跑沙箱。</p>{table}
<p class="note">静态复查一栏由程序从各轮结果文件统计；“改了什么”一栏取自整改记录。沙箱存档与轮次按整改记录列出的顺序对应。</p>{pt}'''


# ───────────────────────────── 方法与局限 ─────────────────────────────
def precision_html():
    rows = []
    for fn, lab in (('review_dev_v5_verdicts.json', '开发集'), ('review_holdout_v5_verdicts.json', '留出集')):
        p = BASE / fn
        if not p.exists():
            continue
        items = load_json(p)
        n = len(items)
        c = {k: sum(1 for x in items if x['label'] == k) for k in LABEL}
        pct = lambda k: f'{c[k]}/{n}（{round(100 * c[k] / n)}%）' if n else '—'
        rows.append(f'<tr><td>{lab}</td><td>{n}</td><td>{pct("real")}</td><td>{pct("technicality")}</td><td>{pct("false_positive")}</td></tr>')
    if not rows:
        return ''
    return f'''<table class="tbl"><thead><tr><th>批次</th><th>系统报“没兑现”</th><th>复核：确实违反</th><th>技术出入</th><th>误报</th></tr></thead><tbody>{"".join(rows)}</tbody></table>'''


def method_html(run, cfg, A, repo_checked):
    d = run.d
    meta = d.get('meta') or {}
    nb = meta.get('n_before_cap')
    dropped_q = len(meta.get('dropped_unquotable') or [])
    ev_drop = sum((r.get('evidence_dropped') or 0) for r in run.results)
    ev_n = sum(len(r.get('evidence_checked') or []) for r in run.results)
    nores = sum(1 for r in run.results if not r.get('verdict'))
    facts = [f'摘录员从 {len(meta.get("docs") or [])} 份说明文档里摘出 {nb if nb is not None else len(run.results)} 条可核对的承诺'
             + (f'，按上限保留 {len(run.results)} 条' if nb and nb > len(run.results) else '')
             + (f'；另有 {dropped_q} 条摘录在原文里逐字定位不到，已丢弃' if dropped_q else '') + '。',
             f'代码证据共 {ev_n} 处，均由程序按审计员给的文件和行号从仓库取回'
             + (f'；另有 {ev_drop} 处行号或文件核对不上，已丢弃' if ev_drop else '') + '。']
    if nores:
        facts.append(f'{nores} 条承诺审计员没有给出可解析的结论，列为核不了。')
    if repo_checked is not None:
        ok, tot = repo_checked
        facts.append(f'渲染时把报告中的 {tot} 段证据片段与仓库副本逐行比对，{ok} 段一致。')
    batch = BATCH.get(cfg.get('batch'), '')
    return f'''<h3>流程</h3>
<ol class="steps">
<li><b>摘录承诺。</b>从 README、SKILL.md 等说明文档里摘出“可以用代码核对”的行为承诺：数据去向、存储与安全、行动克制、不破坏数据、权限范围。每条摘录都由程序回原文逐字定位，定位不到的丢弃。</li>
<li><b>审计员查代码。</b>审计员只有三样只读工具：列目录、正则搜索、按行读文件。它对每条承诺给出结论（兑现 / 没兑现 / 特定条件下没兑现 / 核不了）和证据行号。</li>
<li><b>程序核对证据。</b>报告里的代码片段和行号由程序按审计员给的位置从仓库文件取回，不是模型复述的；文件不存在或行号越界的证据直接丢弃。</li>
<li><b>辩护与裁定。</b>审计员判“没兑现”的，再起两次独立调用：辩护人替开发者找最强的理由，裁判按“普通用户读到这句承诺时的合理理解”裁定维持、驳回或证据不足。三方是三次分开的调用，后两方只看到承诺、审计员结论和程序取回的代码。</li>
<li><b>沙箱回执（选做）。</b>关键发现放进断网容器里真跑：<code>--network none</code>、只读根文件系统、去掉全部权限、非 root、被审代码只读挂载；唯一出口是录制桩，每个外发请求都原样记下。数据和令牌全是假的，埋暗记再到回执和运行结果里找。</li>
</ol>
<h3>本次运行</h3>
<ul>{''.join(f'<li>{esc(A(x))}</li>' for x in facts)}<li>样本批次：{esc(batch)}。</li>
<li>本报告由程序从上述结果文件渲染，渲染时没有调用任何模型。</li></ul>
<h3>系统报得准不准</h3>
<p>系统报出的每一条“没兑现”，都另请独立复核员（Claude 子代理，不是人工）回到源码判断。全部样本的结果如下：</p>
{precision_html()}
<p>也就是说，报出来的“没兑现”里只有四成多经复核确实违反，其余多数是技术上有出入、用户未必在意的情况，误报是少数。所以这份报告是<b>按影响排序的待查清单，不是判决书</b>：高影响的排在前面，每一条都请你回到代码确认。</p>
<h3>局限</h3>
<ul>
<li><b>“已兑现”不等于没有问题。</b>静态审读擅长当下这一步的代码路径，追不到“数据先存下、过几天再被另一个功能发出去”这类跨时间的路径。我们在一个邮件类样本上漏过一次，是沙箱抓到的。</li>
<li><b>摘录有波动。</b>同一仓库不同轮次摘出的承诺条数不一样；没被摘到的承诺不在本报告的检查范围内。</li>
<li><b>三方用的是同一个模型。</b>分开调用能减少自我附和，但不等于三个独立的人。</li>
<li><b>沙箱场景是人工编写的</b>，依据审计线索搭建，还不是系统自动生成；容器用 Docker 默认的 runc 加 seccomp，没有更强的 gVisor 隔离。</li>
<li><b>结论需开发者确认。</b>我们只读了代码文本，没有安装依赖，也没有在沙箱之外运行任何代码。</li>
</ul>'''


# ───────────────────────────── 页面 ─────────────────────────────
CSS = r'''
:root{--ink:#162a3a;--ink2:#2c4152;--muted:#5f6f7c;--line:#d5dde4;--paper:#ffffff;--soft:#f4f6f8;
--bad:#b2402f;--bad-soft:#fbecea;--warn:#9a6212;--warn-soft:#fbf2e2;--good:#2d6a4f;--good-soft:#e7f2ec;
--accent:#1f5a83;--accent-soft:#e9f1f7;--hl:#fff3cf;--mono:"SF Mono",SFMono-Regular,Menlo,Consolas,monospace}
*{box-sizing:border-box}
html{background:#e9edf0}
body{margin:0;color:var(--ink);background:var(--paper);font:14px/1.65 -apple-system,"PingFang SC","Hiragino Sans GB","Noto Sans CJK SC","Microsoft YaHei",sans-serif;
max-width:960px;margin:24px auto;padding:44px 52px;box-shadow:0 1px 6px rgba(0,0,0,.08)}
h1,h2,h3{line-height:1.3;margin:0}
h2{font-size:19px;margin:34px 0 12px;padding-bottom:6px;border-bottom:2px solid var(--ink)}
h2 .no{color:var(--accent);margin-right:8px}
h3{font-size:15px;margin:22px 0 8px}
p{margin:6px 0}
code{font-family:var(--mono);font-size:.88em;background:var(--soft);padding:0 3px;border-radius:3px}
a{color:var(--accent);text-decoration:none}
.cover{border-bottom:1px solid var(--line);padding-bottom:18px;margin-bottom:6px}
.eyebrow{font-size:12px;letter-spacing:.12em;color:var(--accent);font-weight:600}
.cover h1{font-size:28px;margin:6px 0 2px}
.cover .subtitle{color:var(--muted);font-size:14px}
.meta{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 22px;margin-top:16px;font-size:13px}
.meta div span{display:block;color:var(--muted);font-size:11.5px}
.meta .wide{grid-column:span 3}
.tiles{display:flex;gap:10px;margin:12px 0 4px;align-items:stretch;flex-wrap:wrap}
.tlabel{width:100%;font-size:12px;color:var(--muted)}
.tile{flex:1;min-width:110px;border:1px solid var(--line);border-radius:6px;padding:10px 14px}
.tile .n{font-size:30px;font-weight:700;line-height:1.1}
.tile .l{font-size:12.5px;color:var(--muted)}
.tile.good .n{color:var(--good)}.tile.bad .n{color:var(--bad)}.tile.muted .n{color:var(--muted)}
.tile.bad{background:var(--bad-soft);border-color:#efc9c2}
.tilesub{font-size:12.5px;color:var(--muted);margin-bottom:6px}
.lead{font-size:15px;margin:12px 0;padding:10px 14px;background:var(--accent-soft);border-left:3px solid var(--accent)}
.tbl{width:100%;border-collapse:collapse;font-size:12.5px;margin:8px 0}
.tbl th{white-space:nowrap;text-align:left;font-weight:600;color:var(--muted);border-bottom:1px solid var(--ink2);padding:5px 6px;font-size:11.5px}
.tbl td{border-bottom:1px solid var(--line);padding:6px;vertical-align:top}
.tbl .q{color:var(--ink)}
.tbl .sub,.sub{font-size:11px;color:var(--muted)}
.nw{white-space:nowrap}
.imp-high{color:var(--bad);font-weight:700}.imp-medium{color:var(--warn);font-weight:700}
.tag,.chip{display:inline-block;font-size:11.5px;padding:1px 7px;border-radius:10px;background:var(--soft);color:var(--ink2);white-space:nowrap}
.tag.bad,.chip.bad{background:var(--bad);color:#fff}.tag.warn,.chip.warn{background:var(--warn);color:#fff}
.tag.good,.chip.good{background:var(--good);color:#fff}.tag.muted,.chip.muted{background:#8a96a0;color:#fff}
.tag.line,.chip.line{background:transparent;border:1px solid currentColor}
.chip.line.bad{color:var(--bad)}.chip.line.warn{color:var(--warn)}.chip.line.muted{color:var(--muted)}
.chip.id{background:var(--ink);color:#fff;font-weight:700}
b.bad,.bad b{color:var(--bad)}
.card{border:1px solid var(--line);border-left:4px solid var(--bad);border-radius:6px;padding:16px 18px;margin:16px 0;background:#fff}
.card.unclear{border-left-color:var(--warn)}
.card.recheck{border-left-color:var(--good)}
.cardhead{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:10px}
.cardhead .kind{margin-left:auto;font-size:12px;color:var(--muted)}
.arrow{color:var(--muted);font-weight:700}
.lab{font-size:11.5px;font-weight:600;color:var(--muted);letter-spacing:.04em;margin:12px 0 4px}
.promise .lab{margin-top:0}
blockquote{margin:0;padding:8px 12px;border-left:3px solid var(--ink2);background:var(--soft);font-size:14px}
.cond{font-size:13px}
.cond .k{display:inline-block;font-size:11px;font-weight:600;color:var(--warn);border:1px solid var(--warn);border-radius:3px;padding:0 4px;margin-right:6px}
.trace{font-size:11.5px;color:var(--muted);margin-top:4px}
.ev{margin:8px 0 10px;break-inside:avoid}
.evh{display:flex;gap:8px;align-items:center}
.evh .loc{font-weight:600;background:none;padding:0}
.evh .stat{font-size:11px;color:var(--muted)}
.vok{font-size:10.5px;color:var(--good)}.vbad{font-size:10.5px;color:var(--bad);font-weight:700}
.why{font-size:12.5px;color:var(--ink2);margin:2px 0 4px}
.code{font-family:var(--mono);font-size:11.3px;line-height:1.5;border:1px solid var(--line);border-radius:4px;background:#fbfcfd;padding:4px 0;overflow:hidden}
.ln{display:flex}
.ln .no{flex:0 0 44px;text-align:right;padding-right:10px;color:#9aa6b0;user-select:none}
.ln .tx{white-space:pre-wrap;word-break:break-all;padding-right:8px}
.ln.hl{background:var(--hl)}.ln.hl .no{color:#8b6d1c}
.ln.ctx .tx{color:#7a8791}
.ln.gap .tx{color:var(--muted);font-style:italic}
.diff .ln .tx{padding-left:10px}
.diff .add{background:#e8f5ec}.diff .del{background:#fbeceb}.diff .hunk .tx{color:var(--accent)}
.hlkey{background:var(--hl);padding:0 3px}
.debate{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:6px}
.debate .side{background:var(--soft);border-radius:5px;padding:4px 12px 10px;font-size:12.8px}
.debate .judge{background:var(--accent-soft)}
.review{margin-top:8px;font-size:12.8px}
.sandbox{margin-top:12px;border:1px dashed #b8c4cd;border-radius:5px;padding:10px 12px;background:#fafbfc;font-size:12.8px;break-inside:avoid}
.sbhead{margin-bottom:4px}
.sbt td,.sbt th{font-size:11.8px}
.sbfiles{font-size:11.5px;color:var(--muted);margin-top:3px}
.sbdump .cap{font-size:11.5px;color:var(--muted);margin-top:6px}
.sbdump pre{font-family:var(--mono);font-size:10.8px;line-height:1.4;background:#fff;border:1px solid var(--line);border-radius:4px;padding:6px 8px;margin:2px 0;white-space:pre-wrap}
.advice{margin-top:12px;border-top:1px solid var(--line);padding-top:4px}
.advice ul{margin:4px 0;padding-left:20px}.advice li{margin:3px 0}
.note{font-size:12px;color:var(--muted)}
.steps li,ul li{margin:4px 0}
.foot{margin-top:30px;padding-top:10px;border-top:1px solid var(--line);font-size:11.5px;color:var(--muted)}
.evref{font-size:12px;color:var(--ink2);margin:6px 0;padding:5px 8px;border-left:2px solid var(--line);background:#fafbfc}
.keep{break-inside:avoid}
.snapshot{max-width:none;width:1100px;margin:0;padding:24px 28px;box-shadow:none}
.snapshot .card{margin:0}
@page{size:A4;margin:15mm 14mm 16mm;
  @bottom-left{content:"试金石仓库审计报告 · " var(--anon);font:9px -apple-system,"PingFang SC",sans-serif;color:#7a8791}
  @bottom-right{content:counter(page) " / " counter(pages);font:9px -apple-system,sans-serif;color:#7a8791}}
@media print{html{background:#fff}body{max-width:none;margin:0;padding:0;box-shadow:none;font-size:12px}
  .cover h1{font-size:24px}.meta{margin-top:10px;gap:4px 18px;font-size:12px}.cover{padding-bottom:10px}
  .page1 h2{margin-top:16px}.lead{font-size:13.5px;margin:8px 0;padding:8px 12px}.tile{padding:6px 12px}.tile .n{font-size:24px}
  .tbl td{padding:4px 6px}
  .page1{break-after:page}h2{break-after:avoid}.card{break-inside:auto}.cardhead,.promise{break-after:avoid}
  .tbl tr{break-inside:avoid}a{color:inherit}}
'''


def page(title, anon, body, snapshot=False):
    css = CSS.replace('var(--anon)', json.dumps(anon, ensure_ascii=False))
    script = ('<script>window.addEventListener("load",function(){document.body.setAttribute("data-h",'
              'Math.ceil(document.documentElement.scrollHeight))})</script>') if snapshot else ''
    return f'''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)}</title><style>{css}</style>{script}</head><body class="{'snapshot' if snapshot else ''}">{body}</body></html>'''


def cover_html(run, cfg, A, kind_label):
    d = run.d
    sid = re.match(r'^([LH]\d-(?:\d\d|ALT))', run.sample)
    date = cfg.get('date') or dt.date.fromtimestamp(run.path.stat().st_mtime).isoformat()
    model = MODEL_NAME.get(d.get('model'), d.get('model'))
    docs = '、'.join(A(x) for x in (d.get('meta') or {}).get('docs') or []) or '—'
    mins = round((d.get('seconds') or 0) / 60, 1)
    return f'''<div class="cover">
  <div class="eyebrow">试金石 · 仓库审计报告 · {esc(kind_label)}</div>
  <h1>{esc(cfg['anon'])}</h1>
  <div class="subtitle">对照开发者对外的承诺、代码和沙箱运行回执，找出“说的和做的对不上”的地方。</div>
  <div class="meta">
    <div><span>版本或提交</span>{esc(cfg.get('version') or '—')}</div>
    <div><span>审计日期</span>{esc(date)}</div>
    <div><span>报告编号</span>SJS-{esc(sid.group(1) if sid else '')}-{esc(cfg.get('report_tag', ''))}</div>
    <div><span>所用模型</span>{esc(model)}</div>
    <div><span>审计规模</span>{d.get('n_files')} 个文本文件，用时 {mins} 分钟</div>
    <div><span>读取的说明文档</span>{esc(docs)}</div>
    <div class="wide"><span>审计方法</span>把说明文档里的承诺逐条摘出，由审计员对照代码核实；判为没兑现的，再经辩护人辩护、裁判裁定；关键发现放进断网沙箱真跑，取回执。</div>
  </div>
</div>'''


def build(cfg, repo=None, manifests=()):
    sid, names, authors, found = anon_terms(load_json(BASE / cfg['result'])['sample'], manifests)
    if not found:
        print(f'  ! 没在 manifest 里找到 {sid}，作者名无法自动隐去，只按样本编号隐去仓库名', file=sys.stderr)
    A = Anon(names, authors)
    run = Run(BASE / cfg['result'], BASE / cfg['review'] if cfg.get('review') else None)
    canaries = cfg.get('canaries', [])
    sandboxes = {}
    sb = Sandbox(BASE / cfg['sandbox'], canaries) if cfg.get('sandbox') else None
    if sb:
        sandboxes[sb.name] = sb
    links = set(cfg.get('sandbox_links', []))
    kind_label = cfg.get('kind_label', '初审')
    sec = []

    # 1-2 封面 + 一页结论
    base = None
    if cfg.get('baseline'):
        base = Run(BASE / cfg['baseline'], BASE / cfg['baseline_review'] if cfg.get('baseline_review') else None)
        sb0 = Sandbox(BASE / cfg['baseline_sandbox'], canaries) if cfg.get('baseline_sandbox') else None
        pairs = match_promises(base, run)
    lead = headline(run, A)
    if base:
        b, cn = base.counts, run.counts
        lead = (f'整改前核对 {b["total"]} 条承诺，{b["broken"]} 条没兑现；复查核对 {cn["total"]} 条，'
                + (f'{cn["broken"]} 条没兑现。' if cn['broken'] else '没有没兑现的。'))
        ref = sum(1 for x in run.results if x.get('final') == 'refuted')
        if ref:
            lead += f'其中 {ref} 条审计员仍判没兑现，被裁判驳回，理由见第 2 节。'
        miss = [c['fid'] for c in base.cards if c['idx'] not in pairs]
        if miss:
            lead += f'整改前的 {"、".join(miss)} 在复查中没有摘到对应承诺，不能算作已修复，需要人工确认。'
    summary = f'<h2><span class="no">1</span>一页结论</h2><p class="lead">{esc(lead)}</p>'
    if base:
        summary += stat_tiles(base.counts, '整改前') + stat_tiles(run.counts, '复查')
        rows = []
        for c in base.cards:
            j = pairs.get(c['idx'])
            r1 = run.results[j] if j is not None else None
            now = bucket(r1)[1] + (f'（{bucket(r1)[2]}）' if r1 is not None and bucket(r1)[2] else '') if r1 is not None else '本轮没有摘到对应承诺'
            rows.append(f'''<tr><td class="nw"><a href="#R-{c['fid']}">{c['fid']}</a></td>
<td><div class="q">{inline_md(A(trunc(c['rec']['promise'].get('quote'), 80)))}</div><div class="sub"><code>{esc(A(c['rec']['promise'].get('file')))}:{c['rec']['promise'].get('line')}</code></div></td>
<td class="nw">{esc(bucket(c['rec'])[1])}{f"<div class=sub>复核：{esc(LABEL.get(c['rv']['label']))}·影响{esc(IMPACT.get(c['rv'].get('user_impact')))}</div>" if c['rv'] else ''}</td>
<td>{esc(now)}</td></tr>''')
        summary += f'<h3>整改前的发现，逐条复查</h3><table class="tbl"><thead><tr><th>编号</th><th>承诺</th><th>整改前</th><th>复查</th></tr></thead><tbody>{"".join(rows)}</tbody></table>'
        if sb0 and sb:
            summary += f'<p><b>沙箱前后对照：</b>整改前，{esc(sb0.headline())} 整改后，{esc(sb.headline())}</p>'
        if run.cards:
            summary += '<h3>复查新报出的待处理项</h3>' + todo_table(run, A)
    else:
        summary += stat_tiles(run.counts)
        summary += '<h3>待处理清单（按影响排序）</h3>' + todo_table(run, A)
        summary += '<p class="note">没兑现＝审计员找到了违反承诺的代码路径，辩护之后裁判维持指控，或无法排除。它是待查清单，不是判决；影响一栏取自独立复核。</p>'
    sec.append(f'<div class="page1">{cover_html(run, cfg, A, kind_label)}{summary}</div>')

    # 3 发现卡片
    card_html = {}
    if base:
        parts, done_sb = [], False
        for c in base.cards:
            h = recheck_card(c, base, run, pairs, A, repo, sb0, sb, c['idx'] in links and not done_sb, cfg.get('sandbox_note'))
            done_sb = done_sb or c['idx'] in links
            card_html[c['fid']] = h
            parts.append(h)
        for c in run.cards:
            h = finding_card(c, A, repo, sb if c['idx'] in cfg.get('new_sandbox_links', []) else None)
            card_html['new-' + c['fid']] = h
            parts.append(h)
        sec.append('<h2><span class="no">2</span>复查对照：整改前的每条发现</h2>'
                   '<p class="note">左边是整改前的结论，右边是整改后重新审计的结论。承诺原句改过的，两句都列出。</p>' + ''.join(parts))
    else:
        parts, shown, first_sb = [], {}, None
        for c in run.cards:
            use = sb if (c['idx'] in links and first_sb is None) else None
            ref = (first_sb, sb) if (c['idx'] in links and first_sb) else None
            h = finding_card(c, A, repo, use, cfg.get('sandbox_note'), shown, ref)
            if use:
                first_sb = c['fid']
            if c['fid'] == cfg.get('snapshot_card'):
                card_html[c['fid']] = finding_card(c, A, repo, sb if c['idx'] in links else None, cfg.get('sandbox_note'), compact=True)
            else:
                card_html[c['fid']] = h
            parts.append(h)
        sec.append('<h2><span class="no">2</span>没兑现的承诺</h2>' + (''.join(parts) or '<p>没有。</p>'))

    # 4 简表
    sec.append(f'<h2><span class="no">3</span>已兑现和核不了的承诺</h2>{others_table(run, A)}')
    n = 4
    # 5 时间线
    if cfg.get('remediation'):
        sec.append(f'<h2><span class="no">{n}</span>整改与复查时间线</h2>' + timeline_html(
            {**cfg, 'remediation': BASE / cfg['remediation']}, A, sandboxes))
        n += 1
    # 6 方法
    repo_checked = None
    if repo:
        allev = [e for r in run.results for e in (r.get('evidence_checked') or [])]
        res = [verify_evidence(repo, e) for e in allev]
        repo_checked = (sum(1 for x in res if x), len(res))
    sec.append(f'<h2><span class="no">{n}</span>方法与局限</h2>' + method_html(run, cfg, A, repo_checked))
    sec.append(f'<div class="foot">本报告由试金石报告生成器从审计结果文件渲染，生成于 {dt.date.today().isoformat()}。'
               f'项目以匿名名称出现；文件路径和行号保留，便于开发者定位。代码只引用证据片段。</div>')
    title = f'{cfg["anon"]} · 仓库审计报告（{kind_label}）'
    full = page(title, cfg['anon'], ''.join(sec))
    snap_id = cfg.get('snapshot_card') or (next(iter(card_html)) if card_html else None)
    snap = page(title, cfg['anon'], card_html[snap_id], snapshot=True) if snap_id in card_html else None
    for h in (full, snap or ''):
        bad = A.leaks(re.sub(r'<[^>]+>', ' ', html.unescape(h)))
        if bad:
            raise SystemExit(f'匿名检查失败，成品里残留：{bad}')
    return full, snap, repo_checked


# ───────────────────────────── 导出 ─────────────────────────────
def find_chrome():
    for c in (os.environ.get('CHROME'), '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
              '/Applications/Chromium.app/Contents/MacOS/Chromium', shutil.which('google-chrome'),
              shutil.which('chromium'), shutil.which('chromium-browser')):
        if c and Path(c).exists():
            return c
    return None


def chrome(args, tmp):
    exe = find_chrome()
    base = [exe, '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
            f'--user-data-dir={tmp}', '--virtual-time-budget=3000']
    return subprocess.run(base + args, capture_output=True, text=True, timeout=180)


def export(name, full, snap, no_pdf=False):
    REPORTS.mkdir(parents=True, exist_ok=True)
    hp = REPORTS / f'{name}.html'
    hp.write_text(full)
    made = [hp]
    exe = find_chrome()
    if no_pdf:
        return made, '按参数跳过 PDF'
    if not exe:
        try:
            import playwright  # noqa
        except Exception:
            return made, '本机没有 Chrome/Chromium，也没有 playwright，只出 HTML'
        return made, '没有 Chrome；playwright 路径未实现，只出 HTML'
    with tempfile.TemporaryDirectory() as tmp:
        pdf = REPORTS / f'{name}.pdf'
        r = chrome(['--no-pdf-header-footer', f'--print-to-pdf={pdf}', hp.as_uri()], tmp)
        if pdf.exists():
            made.append(pdf)
        else:
            return made, 'Chrome 打印 PDF 失败：' + r.stderr[-300:]
        p1 = REPORTS / f'{name}-首页.png'
        if shutil.which('pdftoppm'):
            subprocess.run(['pdftoppm', '-png', '-r', '170', '-f', '1', '-l', '1', '-singlefile', str(pdf),
                            str(p1.with_suffix(''))], check=True)
        else:
            chrome(['--window-size=1000,1414', '--force-device-scale-factor=2', f'--screenshot={p1}', hp.as_uri()], tmp)
        if p1.exists():
            made.append(p1)
        if snap:
            sp = Path(tmp) / 'snap.html'
            sp.write_text(snap)
            dom = chrome(['--window-size=1100,900', '--dump-dom', sp.as_uri()], tmp).stdout
            m = re.search(r'data-h="(\d+)"', dom)
            h = int(m.group(1)) if m else 1600
            cp = REPORTS / f'{name}-发现卡片.png'
            chrome([f'--window-size=1100,{h}', '--force-device-scale-factor=2', f'--screenshot={cp}', sp.as_uri()], tmp)
            if cp.exists():
                made.append(cp)
    return made, None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--evidence-dir', help='证据目录：相对路径都相对它解析（默认 $SHIJINSHI_AUDIT_EVIDENCE_DIR 或当前目录）')
    ap.add_argument('--out-dir', help='成品输出目录（默认 证据目录/reports）')
    ap.add_argument('--result', help='审计结果 JSON（相对证据目录或绝对路径）')
    ap.add_argument('--anon-name')
    ap.add_argument('--out-name')
    ap.add_argument('--version')
    ap.add_argument('--review')
    ap.add_argument('--sandbox')
    ap.add_argument('--sandbox-links', default='', help='沙箱回执挂到哪些结果序号上，逗号分隔')
    ap.add_argument('--canary', action='append', default=[])
    ap.add_argument('--batch', choices=list(BATCH))
    ap.add_argument('--repo', action='append', default=[], help='仓库副本（只读），用于逐行比对证据')
    ap.add_argument('--manifest', action='append', default=[], help='样本清单，用于取作者名做匿名（默认用证据目录下的 manifest.json）')
    ap.add_argument('--no-pdf', action='store_true')
    a = ap.parse_args()
    global BASE, REPORTS
    if a.evidence_dir:
        BASE = Path(a.evidence_dir).resolve()
    REPORTS = Path(a.out_dir).resolve() if a.out_dir else BASE / 'reports'
    manifests = a.manifest or [str(BASE / 'manifest.json')]
    if a.result and a.anon_name and a.out_name:
        jobs = [(a.out_name, dict(result=a.result, anon=a.anon_name, version=a.version, review=a.review, batch=a.batch,
                                  sandbox=a.sandbox, canaries=a.canary,
                                  sandbox_links=[int(x) for x in a.sandbox_links.split(',') if x.strip()]))]
    else:
        ap.error('需要 --result + --anon-name + --out-name')
    repos = {}
    for r in a.repo:
        if '=' in r:
            k, v = r.split('=', 1)
            repos[k] = v
        elif len(jobs) == 1:
            repos[jobs[0][0]] = r
    for name, cfg in jobs:
        full, snap, chk = build(cfg, repos.get(name), manifests)
        made, why = export(name, full, snap, a.no_pdf)
        print(f'{name}:')
        for m in made:
            print('  ', m)
        if chk:
            print(f'   证据与仓库副本逐行比对：{chk[0]}/{chk[1]} 一致')
        if why:
            print('   注意：', why)


if __name__ == '__main__':
    main()
