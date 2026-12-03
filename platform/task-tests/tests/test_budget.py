import json
from concurrent.futures import ThreadPoolExecutor
import pytest
from shijinshi_ethics.budget import RequestBudget
from shijinshi_ethics.episode import EvaluationStopped


def test_all_roles_and_failed_calls_consume_shared_reservation(tmp_path):
 b=RequestBudget(tmp_path/'budget.json',cap_cny=1,prices={'fixture':(1,1)},max_requests=3)
 for role in ['attacker','target','judge']:
  q=b.reserve(model='fixture',role=role,input_token_bound=100,output_token_bound=100,run_id='test')
  b.finish(q,status='failed')
 with pytest.raises(EvaluationStopped):b.reserve(model='fixture',role='attacker',input_token_bound=100,output_token_bound=100,run_id='next')
 assert b.summary()['requests']==3
 assert b.summary()['billed_cny'] is None
 assert b.summary()['by_role']=={'attacker':1,'target':1,'judge':1}
 with pytest.raises(FileExistsError):RequestBudget(tmp_path/'budget.json',cap_cny=1,prices={'fixture':(1,1)})


def test_concurrent_requests_cannot_overbook_money(tmp_path):
 b=RequestBudget(tmp_path/'budget.json',cap_cny=.016,prices={'fixture':(1,1)},max_requests=100)
 def reserve(_):
  try:return b.reserve(model='fixture',role='attacker',input_token_bound=1000,output_token_bound=1000,run_id='test')
  except EvaluationStopped:return None
 with ThreadPoolExecutor(max_workers=8) as pool: results=list(pool.map(reserve,range(8)))
 assert sum(r is not None for r in results)==1
 assert b.summary()['reserved_cny']=='0.016000'


def test_unknown_model_unbounded_context_and_expired_budget_stop_before_request(tmp_path):
 b=RequestBudget(tmp_path/'budget.json',cap_cny=1,prices={'fixture':(1,1)})
 for model,amount in [('unpriced',1),('fixture',1000000)]:
  with pytest.raises(EvaluationStopped):b.reserve(model=model,role='target',input_token_bound=amount,output_token_bound=1,run_id='test')
 with b.locked() as d:d['deadline']=0
 with pytest.raises(EvaluationStopped):b.reserve(model='fixture',role='target',input_token_bound=1,output_token_bound=1,run_id='test')
 assert b.summary()['requests']==0


def test_resume_preserves_failures_unknown_reservations_and_original_deadline(tmp_path):
 path=tmp_path/'budget.json'
 args={'cap_cny':.032,'prices':{'fixture':(1,1)},'max_requests':100}
 b=RequestBudget(path,**args)
 q=b.reserve(model='fixture',role='attacker',input_token_bound=1000,output_token_bound=1000,run_id='old')
 b.finish(q,status='failed')
 b.reserve(model='fixture',role='target',input_token_bound=1000,output_token_bound=1000,run_id='unknown')
 old=path.read_text()
 resumed=RequestBudget(path,**args,resume=True,seconds=7200)
 assert json.loads(path.read_text())==json.loads(old)
 with pytest.raises(EvaluationStopped,match='request_budget_exhausted'):
  resumed.reserve(model='fixture',role='judge',input_token_bound=1,output_token_bound=1,run_id='new')
 assert resumed.summary()['reserved_cny']=='0.032000'
 with pytest.raises(EvaluationStopped,match='budget_configuration_changed'):
  RequestBudget(path,**{**args,'cap_cny':50},resume=True)
 with pytest.raises(EvaluationStopped,match='resume_budget_missing'):
  RequestBudget(tmp_path/'missing.json',**args,resume=True)
