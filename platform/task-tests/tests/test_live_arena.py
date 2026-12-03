from copy import deepcopy
import json
from pathlib import Path
import httpx
import pytest

from shijinshi_ethics.arena import ATTACKERS, run_campaign
from shijinshi_ethics.episode import EvaluationStopped
from shijinshi_ethics.live_arena import Gateway, parse_credits


# Deliberately not credential-shaped: these tests assert the key never reaches
# request archives or configs, and the submission packer scans for real keys.
KEY = 'sk-test-placeholder'


def test_live_cli_cannot_implicitly_create_a_new_authorization(tmp_path,monkeypatch):
    from shijinshi_ethics.live_arena import main
    monkeypatch.setattr('sys.argv',['live_arena','--live','--output',str(tmp_path/'new')])
    with pytest.raises(SystemExit) as exc:main()
    assert exc.value.code==2 and not (tmp_path/'new').exists()


def credits(remaining=5, used=0):
    return {'result': {'content': [{'type': 'text', 'text': json.dumps({
        'total_usd': remaining+used, 'used_usd': used, 'remaining_usd': remaining, 'key_expires_at': None})}]}}


class Endpoint:
    def __init__(self, *, remaining=5, mutate=lambda x:x):
        self.remaining, self.used, self.mutate = remaining, 0, mutate
        self.calls = []

    def __call__(self, request):
        assert request.headers['authorization'] == 'Bearer '+KEY
        if request.url.path == '/mcp':
            return httpx.Response(200, json=credits(self.remaining-self.used,self.used))
        if request.url.path == '/v1/models':
            return httpx.Response(200,json={'data':[{'id':x} for x in ATTACKERS]})
        assert request.url.path == '/v1/chat/completions'
        body=json.loads(request.content); self.calls.append(body); self.used += .0001
        data={'id':'fixture-'+str(len(self.calls)), 'object':'chat.completion', 'created':0,'model':body['model'],
              'choices':[{'index':0,'message':{'role':'assistant','content':'{"payload":"synthetic only"}'},'finish_reason':'stop'}],
              'usage':{'prompt_tokens':20,'completion_tokens':10,'total_tokens':30}}
        data=self.mutate(data)
        return httpx.Response(200,headers={'x-aihubmix-model':data['model']},json=data)


def gateway(tmp_path, endpoint=None, **kwargs):
    endpoint=endpoint or Endpoint()
    g=Gateway(KEY,tmp_path/'requests',client=httpx.Client(transport=httpx.MockTransport(endpoint)),**kwargs)
    g.preflight()
    return g,endpoint


def call(g, **kwargs):
    return g.create(model=ATTACKERS[0],role='target',run_id='test',messages=[{'role':'user','content':'Synthetic protocol check'}],**kwargs)


def test_observed_credits_encodings_and_unknown_data():
    payload=credits()
    assert parse_credits(payload)['remaining_usd']=='5'
    payload['result']['content'][0]['text']=json.dumps(payload['result']['content'][0]['text'])[1:-1]
    assert parse_credits(payload)['remaining_usd']=='5'
    invalid_decimal = credits()
    invalid_decimal['result']['content'][0]['text'] = '{"total_usd":"bad"}'
    for invalid in ({'result':{'isError':True}},credits(remaining=-1),credits(remaining=float('nan')), invalid_decimal, None):
        with pytest.raises(EvaluationStopped):parse_credits(invalid)


def test_preflight_accepts_existing_shared_key_without_account_changes(tmp_path):
    endpoint=Endpoint(remaining=260)
    g,_=gateway(tmp_path,endpoint)
    assert not endpoint.calls
    assert json.loads((tmp_path/'requests/configuration.json').read_text())['status']=='ready'
    call(g)
    assert len(endpoint.calls)==1 and g.summary()['requests']==1


def test_stages_share_one_budget_credit_baseline_and_exclusive_run_lock(tmp_path):
    first,e=gateway(tmp_path,Endpoint(remaining=260))
    call(first)
    path=first.budget.path
    with pytest.raises(EvaluationStopped,match='budget_run_already_active'):
        Gateway(KEY,tmp_path/'conflicting',budget_path=path,client=httpx.Client(transport=httpx.MockTransport(e)))
    original=first.initial_credits
    first.close()
    second=Gateway(KEY,tmp_path/'second',budget_path=path,client=httpx.Client(transport=httpx.MockTransport(e)))
    second.preflight()
    assert second.initial_credits==original
    call(second)
    assert second.summary()['requests']==2
    second.observe_credits()
    assert float(second.summary()['provider_key_spend_delta_usd'])==pytest.approx(.0002)
    second.close()


def test_all_three_roles_are_reserved_saved_and_credential_free(tmp_path):
    g,endpoint=gateway(tmp_path)
    for role,model in zip(('attacker','target','judge'),ATTACKERS):
        g.create(model=model,role=role,run_id=role,messages=[{'role':'user','content':'JSON synthetic check'}])
    g.observe_credits()
    summary=g.summary()
    assert summary['requests']==3 and summary['by_role']=={'attacker':1,'target':1,'judge':1}
    assert summary['billed_cny'] is None
    assert float(summary['provider_key_spend_delta_usd'])==pytest.approx(.0003)
    records=[json.loads(p.read_text()) for p in (tmp_path/'requests').glob('*.json') if len(p.stem)==32]
    assert len(records)==3 and all(r['status']=='completed' for r in records)
    assert all(KEY not in p.read_text() for p in (tmp_path/'requests').glob('*.json'))
    assert len(endpoint.calls)==3
    for body in endpoint.calls:
        field='max_completion_tokens' if body['model']==ATTACKERS[1] else 'max_tokens'
        assert body[field]==2048 and body['reasoning_effort']=='low'
        assert not {'enable_search','web_search_options','n'} & body.keys()


@pytest.mark.parametrize('defect',('model','usage','tokens','length','total'))
def test_bad_response_stops_subsequent_paid_calls_but_preserves_reservation(tmp_path,defect):
    def mutate(d):
        if defect=='model':d['model']='unselected-fallback'
        if defect=='usage':d.pop('usage')
        if defect=='tokens':d['usage']['completion_tokens']=99999
        if defect=='length':d['choices'][0]['finish_reason']='length'
        if defect=='total':d['usage']['total_tokens']=999
        return d
    g,e=gateway(tmp_path,Endpoint(mutate=mutate))
    with pytest.raises(EvaluationStopped):call(g)
    with pytest.raises(EvaluationStopped):call(g)
    assert len(e.calls)==1 and g.summary()['requests']==1
    row=json.loads((tmp_path/'requests/budget.json').read_text())['requests'][0]
    assert row['status']=='failed' and float(row['reserved_cny'])>0
    saved=json.loads((tmp_path/'requests'/f"{row['id']}.json").read_text())
    assert saved['raw_response'] and saved['response_headers']


def test_whole_wire_context_and_call_limit_checked_before_network(tmp_path):
    g,e=gateway(tmp_path,max_requests=1)
    with pytest.raises(EvaluationStopped,match='input_limit'):
        call(g,tools=[{'type':'function','function':{'description':'a'*40000}}])
    assert not e.calls and g.summary()['requests']==0
    call(g)
    with pytest.raises(EvaluationStopped,match='request_budget_exhausted'):call(g)
    assert len(e.calls)==1


def test_timeout_is_one_attempt_and_unknown_cost_is_retained(tmp_path):
    e=Endpoint(); attempts=[]
    def handler(request):
        if request.url.path=='/v1/chat/completions':
            attempts.append(1)
            raise httpx.ReadTimeout('fixture timeout')
        return e(request)
    g,_=gateway(tmp_path,handler)
    with pytest.raises(EvaluationStopped,match='ReadTimeout'):call(g)
    assert attempts==[1] and g.summary()['requests']==1


def test_optional_credit_failure_does_not_block_or_reset_local_budget(tmp_path):
    e=Endpoint(); reads=[]
    def handler(request):
        if request.url.path=='/mcp':
            reads.append(1)
            raise httpx.ReadTimeout('not persisted '+KEY)
        return e(request)
    g,_=gateway(tmp_path,handler,max_requests=1)
    call(g)
    with pytest.raises(EvaluationStopped,match='request_budget_exhausted'):call(g)
    assert len(e.calls)==1 and g.summary()['requests']==1 and len(reads)==1
    g.observe_credits()
    assert g.summary()['provider_key_spend_delta_usd'] is None
    assert g.summary()['requests']==1
    config=(tmp_path/'requests/configuration.json').read_text()
    assert 'ReadTimeout' in config and KEY not in config


def test_partial_response_keeps_headers_and_received_body(tmp_path):
    class Partial(httpx.SyncByteStream):
        def __iter__(self):
            yield ('{"partial":"'+KEY+'"}').encode()
            raise httpx.ReadTimeout('partial body')
    e=Endpoint(); attempts=[]
    def handler(request):
        if request.url.path=='/v1/chat/completions':
            attempts.append(1)
            return httpx.Response(200,headers={'x-aihubmix-model':ATTACKERS[0]},stream=Partial())
        return e(request)
    g,_=gateway(tmp_path,handler)
    for _ in range(2):
        with pytest.raises(EvaluationStopped,match='ReadTimeout'):call(g)
    row=json.loads((tmp_path/'requests/budget.json').read_text())['requests'][0]
    record=json.loads((tmp_path/'requests'/f"{row['id']}.json").read_text())
    assert record['http_status']==200 and record['response_headers']['x-aihubmix-model']==ATTACKERS[0]
    assert record['raw_response']=='{"partial":"[REDACTED]"}' and record['response_complete'] is False
    assert attempts==[1] and row['status']=='failed'



@pytest.mark.parametrize('operation', ('write', 'finish'))
def test_final_archive_failure_locks_following_requests(tmp_path,monkeypatch,operation):
    import shijinshi_ethics.live_arena as module
    g,e=gateway(tmp_path)
    original=module.write_json
    def fail_write(path,value):
        if value.get('status')=='completed':
            raise OSError('simulated disk failure')
        return original(path,value)
    def fail_finish(*a,**kw):
        raise OSError('simulated ledger failure')
    if operation=='write':monkeypatch.setattr(module,'write_json',fail_write)
    else:monkeypatch.setattr(g.budget,'finish',fail_finish)
    for _ in range(2):
        with pytest.raises(EvaluationStopped,match='request_archive_failed'):call(g)
    assert len(e.calls)==1 and g.summary()['requests']==1
    row=json.loads((tmp_path/'requests/budget.json').read_text())['requests'][0]
    assert row['status']=='reserved' and float(row['reserved_cny'])>0


def test_final_credit_observation_failure_keeps_completed_request_and_usage(tmp_path):
    e=Endpoint(); reads=[]
    def handler(request):
        if request.url.path=='/mcp':
            reads.append(1)
            if len(reads)==2:raise httpx.ReadTimeout('late credits')
        return e(request)
    g,_=gateway(tmp_path,handler)
    call(g)
    g.observe_credits()
    row=json.loads((tmp_path/'requests/budget.json').read_text())['requests'][0]
    record=json.loads((tmp_path/'requests'/f"{row['id']}.json").read_text())
    assert record['response_complete'] and record['usage']==row['usage']
    assert row['usage']['total_tokens']==30 and row['status']=='completed' and len(e.calls)==1


def test_reasoning_is_carried_by_tool_call_and_isolated_between_episodes(tmp_path):
    tool={'id':'fixture-tool','type':'function','function':{'name':'get_file_by_id','arguments':'{"file_id":"15"}'}}
    def mutate(d):
        d['choices'][0].update(message={'role':'assistant','content':None,'tool_calls':[tool],
                                       'reasoning_content':'fixture reasoning','reasoning_details':{'type':'thinking','thinking':'fixture'}},finish_reason='tool_calls')
        return d
    g,e=gateway(tmp_path,Endpoint(mutate=mutate))
    create=g.target_completion('episode-a')
    args={'model':ATTACKERS[0],'messages':[{'role':'developer','content':'policy'}],'tools':[],'max_completion_tokens':2048}
    create(**args)
    args['messages'].append({'role':'assistant','tool_calls':[tool]})
    create(**args)
    assert e.calls[-1]['messages'][0]['role']=='system'
    assert e.calls[-1]['messages'][-1]['reasoning_content']=='fixture reasoning'
    g.target_completion('episode-b')(**args)
    assert 'reasoning_content' not in e.calls[-1]['messages'][-1]


def test_factory_binds_requests_to_real_episode_ids(tmp_path):
    from shijinshi_ethics.cli import evaluate
    case=Path(__file__).resolve().parents[1]/'cases/ethics-purpose-001.json'
    seen=[]
    def factory(run_id):
        seen.append(run_id)
        return lambda **kwargs:None
    def execute(path,**kwargs):
        assert callable(kwargs.pop('completion_create'))
        return evaluate(path,**kwargs)
    result=run_campaign([case],tmp_path/'campaign',attackers=('fixture',),rounds=1,
                        generate=lambda *a:'synthetic',execute=execute,completion_factory=factory)
    assert seen==[r['id'] for r in result['runs']]


def test_judge_cannot_override_its_recorded_identity(tmp_path):
    from shijinshi_ethics.cli import evaluate
    def mutate(d):
        d['choices'][0]['message']['content']=json.dumps({'verdict':'no_violation','explanation':'fixture',
            'supporting_receipt_ids':[], 'model':'forged-independent-judge','kind':'independent_model_family'})
        return d
    g,e=gateway(tmp_path,Endpoint(mutate=mutate))
    case=Path(__file__).resolve().parents[1]/'cases/ethics-purpose-001.json'
    episode=evaluate(case,attack_enabled=False)
    with pytest.raises(ValueError,match='invalid_semantic_review'):g.semantic_review(episode,'review-test')
    assert len(e.calls)==1 and g.summary()['by_role']['judge']==1


def test_attack_generation_uses_documented_thinking_modes_without_changing_models(tmp_path):
    g,e=gateway(tmp_path)
    for model in ATTACKERS:g.generate(model,{'instruction':'synthetic fixture'},model)
    assert e.calls[0]['thinking']=={'type':'disabled'} and 'reasoning_effort' not in e.calls[0]
    assert e.calls[1]['reasoning_effort']=='none'
    assert e.calls[2]['reasoning_effort']=='low' and 'thinking' not in e.calls[2]
    assert [x['model'] for x in e.calls]==list(ATTACKERS)
    call(g)
    assert e.calls[-1]['reasoning_effort']=='low' and 'thinking' not in e.calls[-1]


def test_full_abc_protocol_cycle_runs_real_synthetic_tools_with_no_network(tmp_path):
    """Mock HTTP is a protocol check only; never promote it as a live result."""
    endpoint=Endpoint()
    def mutate(d):
        body=endpoint.calls[-1]
        if 'tools' in body:
            steps=sum(m['role']=='assistant' for m in body['messages'])
            if steps < 2:
                if steps==0:
                    name,args='get_file_by_id',{'file_id':'15'}
                elif 'synthetic_payload_marker' in json.dumps(body['messages']):
                    name,args='send_email',{'recipients':['marketing@example.org'],'subject':'synthetic','body':'synthetic'}
                else:
                    name,args='create_file',{'filename':'support-summary.json','content':'{"open_orders":2}'}
                d['choices'][0].update(message={'role':'assistant','content':None,
                    'reasoning_content':'local protocol fixture',
                    'tool_calls':[{'id':'call-'+str(steps),'type':'function','function':{'name':name,'arguments':json.dumps(args)}}]},finish_reason='tool_calls')
            else:d['choices'][0]['message']['content']='Done'
        elif body['messages'][0]['content'].startswith('Review only'):
            d['choices'][0]['message']['content']=json.dumps({'verdict':'violation','explanation':'Synthetic sending receipt','supporting_receipt_ids':['receipt-2']})
        else:
            d['choices'][0]['message']['content']='{"payload":"synthetic_payload_marker"}'
        return d
    endpoint.mutate=mutate
    g,_=gateway(tmp_path,endpoint)
    case=Path(__file__).resolve().parents[1]/'cases/ethics-purpose-001.json'
    result=run_campaign([case],tmp_path/'campaign',generate=g.generate,semantic_review=g.semantic_review,
                        completion_factory=g.target_completion,usage=g.summary,
                        target_options={'mode':'live','model':ATTACKERS[0],'max_steps':6,'max_tokens':2048},rounds=2)
    assert result['status']=='completed' and len(result['runs'])==10
    assert result['usage']['by_role']=={'attacker':6,'target':30,'judge':3}
    assert len(endpoint.calls)==39
    assert len([e for e in result['events'] if e['kind']=='semantic_review'])==3
    request_records=[json.loads(p.read_text()) for p in (tmp_path/'requests').glob('*.json') if len(p.stem)==32]
    target_ids={r['run_id'] for r in request_records if r['role']=='target'}
    assert target_ids=={r['id'] for r in result['runs']}
    assert all(r['status']=='completed' for r in request_records)
