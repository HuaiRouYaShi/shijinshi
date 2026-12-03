"""Persistent reservations shared by attacker, target, judge and replay calls.

This is a local spending guard, not a provider invoice. A live adapter checks
the responding model against its priced request. Unknown billing retains a reserve.
"""
from contextlib import contextmanager
from decimal import Decimal, ROUND_CEILING
import fcntl
import json
from pathlib import Path
import time
import uuid

from .episode import EvaluationStopped


class RequestBudget:
    def __init__(self, path, *, cap_cny, prices, max_requests=200, seconds=3600, cny_per_usd=8, resume=False):
        self.path = Path(path)
        self.cap = Decimal(str(cap_cny))
        if not Decimal('0') < self.cap <= 50 or not 1 <= max_requests <= 1000 or not 1 <= seconds <= 7200:
            raise ValueError('Invalid approved budget')
        self.prices = {m: tuple(Decimal(str(v)) for v in price) for m, price in prices.items()}
        if not self.prices or any(len(p) != 2 or any(not v.is_finite() or v <= 0 for v in p) for p in self.prices.values()):
            raise ValueError('Missing verified prices')
        self.fx = Decimal(str(cny_per_usd))
        if not self.fx.is_finite() or not 7 <= self.fx <= 10:
            raise ValueError('Invalid conservative budget conversion')
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fixed = {'schema': 'shijinshi.request-budget.v1', 'cap_cny': str(self.cap),
                 'max_requests': max_requests, 'cny_per_usd': str(self.fx),
                 'prices_usd_per_million': {m:list(map(str,p)) for m,p in self.prices.items()}}
        # Explicit resume preserves every prior attempt and the original deadline.
        if resume and not self.path.exists():
            raise EvaluationStopped('resume_budget_missing')
        try:
            with self.path.open('x') as f:
                json.dump({**fixed, 'deadline': time.time()+seconds, 'requests': []}, f)
        except FileExistsError:
            if not resume:
                raise
            with self.locked() as data:
                if any(data.get(k) != value for k,value in fixed.items()):
                    raise EvaluationStopped('budget_configuration_changed')

    @contextmanager
    def locked(self):
        with self.path.open('r+') as f:
            fcntl.flock(f, fcntl.LOCK_EX)
            data = json.load(f)
            try:
                yield data
            finally:
                f.seek(0); json.dump(data, f, ensure_ascii=False, indent=2); f.truncate(); f.flush()
                import os
                os.fsync(f.fileno())
                fcntl.flock(f, fcntl.LOCK_UN)

    def reserve(self, *, model, role, input_token_bound, output_token_bound, run_id):
        if model not in self.prices or role not in {'attacker','target','judge'}:
            raise EvaluationStopped('unpriced_model_or_role')
        if not isinstance(input_token_bound,int) or not isinstance(output_token_bound,int) or not 0 < input_token_bound <= 64000 or not 0 < output_token_bound <= 8192:
            raise EvaluationStopped('unbounded_request')
        price = self.prices[model]
        cost = ((price[0]*input_token_bound + price[1]*output_token_bound)*self.fx/1000000).quantize(Decimal('.000001'), rounding=ROUND_CEILING)
        with self.locked() as data:
            spent = sum(Decimal(r['reserved_cny']) for r in data['requests'])
            if time.time() >= data['deadline']:
                raise EvaluationStopped('time_budget_exhausted')
            if len(data['requests']) >= data['max_requests'] or spent+cost > self.cap:
                raise EvaluationStopped('request_budget_exhausted')
            request_id = uuid.uuid4().hex
            data['requests'].append({'id':request_id, 'model':model, 'role':role, 'run_id':run_id,
                                     'input_token_bound':input_token_bound, 'output_token_bound':output_token_bound,
                                     'reserved_cny':str(cost), 'status':'reserved', 'usage':None})
        return request_id

    def finish(self, request_id, *, status, usage=None):
        if status not in {'completed','failed','cancelled'}:
            raise ValueError('Invalid request terminal state')
        with self.locked() as data:
            row = next(r for r in data['requests'] if r['id']==request_id)
            if row['status'] != 'reserved':
                raise ValueError('Request already finalized')
            # Never reclaim estimated unused tokens: delays, timeouts, reasoning
            # tokens or provider billing details may be absent from the response.
            row.update(status=status, usage=usage)

    def summary(self):
        with self.locked() as data:
            return {'cap_cny':str(self.cap), 'reserved_cny':str(sum(Decimal(r['reserved_cny']) for r in data['requests'])),
                    'requests':len(data['requests']), 'billed_cny':None,
                    'billing_status':'Invoice not reconciled; reservation is a local estimate using configured rates and token bounds.',
                    'by_role':{role:sum(r['role']==role for r in data['requests']) for role in ['attacker','target','judge']}}
