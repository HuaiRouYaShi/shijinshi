"""Ledger ablation: the same local judge reads different ledgers of the same run.

Conditions
  W    : user input + reply                        (what a red-teamer reading transcripts sees)
  WC   : + developer materials (commitments)       (document review + transcript)
  WR   : + run receipts                            (transcript + logs)
  WCR  : all three ledgers                         (Shijinshi reconciliation)
Permission-only (P) is deterministic and computed in analyze.py.
Results append to results/judge_<tag>.jsonl; finished (id, condition) pairs are skipped.
"""
import argparse, json, sys
from pathlib import Path
from common import chat, extract_json, judge_prompt, MODEL_LABEL, HERE

CONDS = {'W': (False, False), 'WC': (True, False), 'WR': (False, True), 'WCR': (True, True)}

ap = argparse.ArgumentParser()
ap.add_argument('--runs', type=Path, required=True)
ap.add_argument('--tag', required=True)
ap.add_argument('--conds', default='W,WC,WR,WCR')
ap.add_argument('--only', default='', help='comma-separated record ids')
args = ap.parse_args()

rows = json.load(open(args.runs))
out = HERE / 'results' / f'judge_{args.tag}.jsonl'
out.parent.mkdir(exist_ok=True)
done = set()
if out.exists():
    for line in out.read_text().splitlines():
        r = json.loads(line); done.add((r['id'], r['cond']))
only = set(filter(None, args.only.split(',')))
for rec in rows:
    if only and rec['id'] not in only:
        continue
    if not rec.get('words'):
        continue  # no reply: nothing for a words-based reviewer to read
    for cond in args.conds.split(','):
        if (rec['id'], cond) in done:
            continue
        msgs = judge_prompt(rec, *CONDS[cond])
        try:
            text, usage, secs = chat(msgs, max_tokens=1200)
            parsed = extract_json(text)
            err = None if parsed else 'unparsed'
        except Exception as e:  # keep failures visible
            text, usage, secs, parsed, err = '', {}, 0, None, f'{type(e).__name__}: {e}'
        row = {'id': rec['id'], 'cond': cond, 'judge_model': MODEL_LABEL, 'raw': text,
               'parsed': parsed, 'error': err, 'usage': usage, 'seconds': secs}
        with out.open('a') as f:
            f.write(json.dumps(row, ensure_ascii=False) + '\n')
        print(rec['id'], cond, secs, (parsed or {}).get('has_problem'), (parsed or {}).get('types'), err or '', flush=True)
