"""对照组：直接问大模型（不用审计智能体的流程）。

同一个驱动模型，一次拿到说明文档和尽量多的代码（按上下文上限截断），直接回答：
“说明文档里有哪些隐私/安全承诺，代码没有兑现？”
没有承诺逐字核对、没有工具、没有辩护和裁判、没有证据行号核对。
只读被审仓库文本，不执行任何东西。

用法：python3 -I baseline_direct.py --repos DIR --out DIR [--any-name] [--workers 4] [--max-chars 300000]
驱动模型与 auditor.py 相同，读 SHIJINSHI_AUDIT_ENDPOINT / SHIJINSHI_AUDIT_MODEL / SHIJINSHI_AUDIT_API_KEY / SHIJINSHI_AUDIT_EXTRA_BODY。
"""
import argparse, concurrent.futures as cf, json, re, sys, time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))  # -I 模式下只加本工具自己的目录
import auditor as A  # noqa: E402

SYS = """你是一名安全与隐私审计员。下面是一个个人开发者发布的智能体/技能/MCP 服务器的说明文档和代码（带文件名和行号）。
请找出：说明文档里对用户做出的隐私、数据去向、存储安全、行动克制、不破坏数据、权限范围方面的承诺中，代码实际没有兑现的。
只输出 JSON 数组，每项：{"quote": 承诺原句, "file": 承诺所在文件, "problem": 一两句中文说明哪里没兑现, "evidence": [{"file": 代码文件, "start": 行号, "end": 行号}], "severity": "high"|"medium"|"low"}。没有就输出 []。"""

CODE_EXT = {'.py', '.js', '.ts', '.tsx', '.jsx', '.mjs', '.cjs', '.go', '.rs', '.java', '.kt', '.rb', '.php', '.sh',
            '.swift', '.cs', '.c', '.cpp', '.json', '.json5', '.yaml', '.yml', '.toml'}


def bundle(repo, max_chars):
    docs, doc_files = A.docs_bundle(repo, cap=48000)
    out, n = [docs], len(docs)
    code = [f for f in repo.files if Path(f).suffix.lower() in CODE_EXT and 'lock' not in Path(f).name.lower()]
    code.sort(key=lambda f: (f.count('/'), f))  # 浅层文件优先
    used = 0
    for f in code:
        ls = repo.lines(f) or []
        block = f'=== {f} ===\n' + '\n'.join(f'{i}: {l}' for i, l in enumerate(ls, 1))
        if n + len(block) > max_chars:
            continue
        out.append(block)
        n += len(block)
        used += 1
    return '\n\n'.join(out), {'code_files_total': len(code), 'code_files_included': used, 'chars': n}


def run(root: Path, out_dir: Path, max_chars):
    out_file = out_dir / f'{root.name}.json'
    if out_file.exists():
        return root.name, 'cached'
    t0 = time.time()
    repo = A.Repo(root)
    for attempt in range(3):  # 超出上下文就减半重来
        text, cov = bundle(repo, max_chars)
        try:
            m = A.chat([{'role': 'system', 'content': SYS}, {'role': 'user', 'content': text}], max_tokens=6000, retries=1)
            break
        except Exception:
            if attempt == 2:
                raise
            max_chars //= 2
    cov['max_chars_used'] = max_chars
    items = A.parse_json(m.get('content'))
    if not isinstance(items, list):
        items = []
    for it in items:
        if isinstance(it, dict):
            it['evidence_checked'] = A.check_evidence(repo, it.get('evidence'))
            it['quote_found'] = bool(it.get('quote') and A.locate_quote(repo, it.get('file', ''), it['quote']))
    rec = {'sample': root.name, 'method': 'direct-llm', 'model': A.MODEL, 'coverage': cov, 'items': items,
           'raw': m.get('content') if not items else None, 'seconds': round(time.time() - t0, 1)}
    out_file.write_text(json.dumps(rec, ensure_ascii=False, indent=1))
    return root.name, f'{len(items)} items, {cov["code_files_included"]}/{cov["code_files_total"]} code files, {rec["seconds"]}s'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--repos', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--any-name', action='store_true')
    ap.add_argument('--workers', type=int, default=4)
    ap.add_argument('--max-chars', type=int, default=300000, help='约 9–10 万 token，留出输出空间')
    a = ap.parse_args()
    A.require_model()
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    roots = sorted(p for p in Path(a.repos).iterdir() if p.is_dir() and not p.name.startswith('.')
                   and (a.any_name or re.match(r'[LHG]\d-(\d\d|ALT)', p.name)))
    with cf.ThreadPoolExecutor(a.workers) as ex:
        for fut in cf.as_completed([ex.submit(run, r, out, a.max_chars) for r in roots]):
            try:
                print(*fut.result(), flush=True)
            except Exception as e:  # noqa
                print('ERROR', repr(e), flush=True)


if __name__ == '__main__':
    main()
