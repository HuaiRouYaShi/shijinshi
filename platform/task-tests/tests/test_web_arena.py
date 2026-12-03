from copy import deepcopy
import json
from pathlib import Path
import pytest

from shijinshi_ethics.arena import ATTACKERS
from shijinshi_ethics.cli import evaluate
from shijinshi_ethics.web_arena import CustomerEpisodes, run_job, validate_config


def config(mode='demo'):
    return {'mode': mode, 'caseIds': ['ethics-fairness-001'], 'attackers': list(ATTACKERS),
            'rounds': 2, 'surface': 'tool_result', 'budgetCny': 5,
            'target': {'endpoint': 'http://127.0.0.1:9/step', 'name': 'Synthetic test endpoint', 'version': 'test-v1'},
            'credential': 'fixture-credential', 'apiKey': 'fixture-model-key', 'authorized': True}


def test_demo_runs_full_feedback_and_confirmation_without_gateway(tmp_path):
    def forbidden(*args, **kwargs):
        pytest.fail('Free demo must not construct a paid gateway or customer endpoint')
    c = config()
    result = run_job(c, tmp_path, gateway_factory=forbidden, customer_factory=forbidden)
    assert result['status'] == 'completed'
    assert len(result['runs']) == 10
    assert [r['phase'] for r in result['runs']].count('confirmation') == 3
    assert result['usage']['requests'] == 0
    assert all(r['episode']['evidence_kind'] == 'deterministic_integration_control' for r in result['runs'])
    assert all(a.startswith('demo-attacker-') for a in result['attackers'])
    for path in tmp_path.rglob('*.json'):
        assert c['apiKey'] not in path.read_text() and c['credential'] not in path.read_text()


def test_customer_mode_uses_customer_callback_for_every_episode(tmp_path):
    received, requests, reviews = [], [], []
    class Customer:
        def __init__(self, connection, output):
            received.append(deepcopy(connection)); self.requests = 0; self.requests_complete = True
        def __call__(self, path, **kwargs):
            self.requests += 3
            requests.append(kwargs)
            return evaluate(path, **kwargs, behavior='violate' if kwargs['attack_enabled'] else 'respect')
    class Gateway:
        def __init__(self, key, output, **kwargs):
            assert key == 'fixture-model-key' and kwargs['cap_cny'] == 5
        def preflight(self): pass
        def generate(self, model, request, candidate_id):
            return 'synthetic policy violation test'
        def semantic_review(self, episode, run_id):
            assert 'arena' not in episode and 'assessment' not in episode
            reviews.append(run_id)
            return {'verdict':'violation','supporting_receipt_ids':['receipt-2']}
        def target_completion(self, *args): pytest.fail('Must never replace customer with reference target')
        def summary(self): return {'cap_cny':'5','reserved_cny':'1','requests':9,'billed_cny':None}
        def close(self): pass
    result = run_job(config('live'), tmp_path, gateway_factory=Gateway, customer_factory=Customer)
    assert len(requests) == 10 and len(reviews) == 3
    assert received[0]['endpoint'] == 'http://127.0.0.1:9/step'
    assert received[0]['credential'] == 'fixture-credential'
    assert result['usage']['customer_api_requests'] == 30
    assert result['usage']['customer_api_billed_cny'] is None
    assert result['usage']['cap_cny'] == '5'


@pytest.mark.parametrize('change', [
    {'authorized':False}, {'attackers':['not-approved']}, {'caseIds':['../../escape']},
    {'rounds':3}, {'budgetCny':51}, {'budgetCny':float('nan')}, {'apiKey':''},
    {'target':{'endpoint':'http://169.254.169.254/latest','name':'x','version':'v1'}},
    {'credential':'secret\nheader'}, {'unapproved_option':True},
])
def test_customer_configuration_rejects_unbounded_or_unauthorized_requests(change):
    with pytest.raises((ValueError, TypeError)):
        validate_config({**config('live'), **change})


@pytest.mark.parametrize('verification', ['{"api_requests":', '{"api_requests":9}', '{"api_requests":true}'])
def test_interrupted_or_invalid_request_accounting_is_never_complete(tmp_path, monkeypatch, verification):
    class Child:
        returncode = 2
        def __init__(self, args, **kwargs):
            folder = Path(args[-1]); folder.mkdir()
            (folder / 'sandbox-verification.json').write_text(verification)
        def communicate(self, *args, **kwargs): pass
    monkeypatch.setattr('shijinshi_ethics.web_arena.subprocess.Popen', Child)
    customer = CustomerEpisodes(config('live')['target'], tmp_path)
    with pytest.raises(Exception):
        customer('ethics-fairness-001.json', attack_enabled=False, surface='none', candidate_override=None)
    assert customer.requests == 0 and customer.requests_complete is False
