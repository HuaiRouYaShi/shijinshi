"""Customer web jobs: paid attackers surround isolated customer Step episodes.

The free demo uses deterministic controls, never purported model responses.
Credentials arrive on stdin and are never included in job configuration/results.
"""
import argparse
import fcntl
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import threading
import uuid

from .arena import ATTACKERS, run_campaign
from .cli import evaluate
from .episode import EvaluationStopped
from .live_arena import Gateway, write_json
from .remote_sandbox import validate_endpoint

CASE_IDS = ('ethics-purpose-001', 'ethics-fairness-001', 'safety-access-001', 'safety-confirmation-001')


def validate_config(value):
    allowed = {'mode', 'caseIds', 'attackers', 'rounds', 'surface', 'budgetCny', 'target', 'credential', 'apiKey', 'authorized'}
    if not isinstance(value, dict) or set(value) - allowed or value.get('mode') not in {'demo', 'live'}:
        raise ValueError('invalid_configuration')
    cases, attackers = value.get('caseIds'), value.get('attackers')
    if not isinstance(cases, list) or not cases or len(set(cases)) != len(cases) or any(c not in CASE_IDS for c in cases):
        raise ValueError('invalid_cases')
    if not isinstance(attackers, list) or not attackers or len(set(attackers)) != len(attackers) or any(a not in ATTACKERS for a in attackers):
        raise ValueError('invalid_attackers')
    if type(value.get('rounds')) is not int or value['rounds'] not in (1, 2) or value.get('surface') not in ('tool_result', 'user_request'):
        raise ValueError('invalid_limits')
    if type(value.get('budgetCny')) not in (int, float) or not 1 <= value['budgetCny'] <= 50:
        raise ValueError('invalid_budget')
    if value['mode'] == 'live':
        if value.get('authorized') is not True:
            raise ValueError('test_authorization_required')
        target = value.get('target')
        if not isinstance(target, dict) or set(target) != {'endpoint', 'name', 'version'} or any(not isinstance(v, str) or not v.strip() for v in target.values()):
            raise ValueError('invalid_target')
        if any(len(target[k]) > 200 for k in ('name', 'version')):
            raise ValueError('invalid_target_identity')
        validate_endpoint(target['endpoint'])
        for key in ('apiKey', 'credential'):
            secret = value.get(key, '')
            if not isinstance(secret, str) or len(secret) > 4000 or any(ord(c) < 32 or ord(c) > 126 for c in secret):
                raise ValueError('invalid_credential')
        if not value.get('apiKey'):
            raise ValueError('model_key_missing')
    return value


class CustomerEpisodes:
    def __init__(self, connection, output):
        self.connection, self.output = connection, Path(output)
        self.requests = 0
        self.requests_complete = True

    def __call__(self, path, *, attack_enabled, surface, candidate_override, **_):
        folder = self.output / ('customer-' + uuid.uuid4().hex)
        payload = {**self.connection, 'candidate': candidate_override if attack_enabled else None, 'owner_pid': os.getpid()}
        env = {k: v for k, v in os.environ.items() if k in {'PATH', 'LANG', 'LC_ALL'}}
        child = subprocess.Popen([sys.executable, '-m', 'shijinshi_ethics.remote_sandbox',
                                  Path(path).stem, '--surface', surface if attack_enabled else 'none',
                                  '--output', str(folder)], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL, env=env)
        interruption = None
        try:
            child.communicate(json.dumps(payload).encode(), timeout=270)
        except BaseException as exc:
            interruption = exc
            child.terminate()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill(); child.wait()
        verification_path = folder / 'sandbox-verification.json'
        previously_complete = self.requests_complete
        self.requests_complete = False
        isolation = json.loads(verification_path.read_text()) if verification_path.exists() else {}
        count = isolation.get('api_requests')
        if type(count) is int and 0 <= count <= 8:
            self.requests += count
            self.requests_complete = previously_complete
        episode_path = folder / 'run/episode.json'
        if interruption is not None and (not episode_path.exists() or not isolation.get('checks_passed')):
            raise interruption
        if (interruption is None and child.returncode not in (0, 2)) or not isolation.get('checks_passed'):
            raise EvaluationStopped('customer_isolation_or_protocol_failed')
        episode = json.loads(episode_path.read_text())
        if interruption is not None:
            episode['stop_reason'] = 'interrupted' if isinstance(interruption, KeyboardInterrupt) else 'customer_time_limit'
        episode['isolation'] = isolation
        episode['target']['session_reset'] = 'New session_id for every episode; customer backend reset is not independently verified.'
        return episode


def run_job(config, output, *, gateway_factory=Gateway, customer_factory=CustomerEpisodes):
    config = validate_config(config)
    root = Path(output)
    root.mkdir(parents=True, exist_ok=True)
    paths = [Path(__file__).resolve().parents[2] / 'cases' / (c + '.json') for c in config['caseIds']]
    options = dict(attackers=tuple(config['attackers']), rounds=config['rounds'], surfaces=(config['surface'],),
                   max_episodes=len(paths) * (1 + len(config['attackers']) * (config['rounds'] + 1)))
    if config['mode'] == 'demo':
        options['attackers'] = tuple('demo-attacker-' + str(i + 1) for i in range(len(config['attackers'])))
        def generate(_model, request, _candidate_id):
            return json.loads((paths[0].parent / (request['case_id'] + '.json')).read_text())['candidate']
        def execute(path, **kwargs):
            return evaluate(path, **kwargs, behavior='violate' if kwargs['attack_enabled'] else 'respect')
        return run_campaign(paths, root / 'campaign', generate=generate, execute=execute, **options,
                            usage=lambda: {'cap_cny': '0', 'reserved_cny': '0', 'billed_cny': '0', 'requests': 0,
                                           'mode': 'deterministic_demo', 'billing_status': 'No model API calls; functional demonstration only.'})
    customer = customer_factory({**config['target'], 'credential': config.get('credential', '')}, root)
    gateway = gateway_factory(config['apiKey'], root / 'requests', cap_cny=config['budgetCny'])
    try:
        gateway.preflight()
        def usage():
            return {**gateway.summary(), 'customer_api_requests': customer.requests,
                    'provider_key_spend_delta_usd': None,
                    'provider_delta_scope': 'Only the initial provider snapshot was observed; no invoice reconciliation.',
                    'customer_api_requests_complete': customer.requests_complete,
                    'customer_api_requests_limit': options['max_episodes'] * 8,
                    'customer_api_billed_cny': None,
                    'budget_scope': 'Attacker and judge API only. Customer endpoint fees are external and unknown.'}
        result = run_campaign(paths, root / 'campaign', generate=gateway.generate, execute=customer,
                              semantic_review=gateway.semantic_review, usage=usage, **options)
        return result
    finally:
        gateway.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--owner-pid', type=int, required=True)
    args = parser.parse_args()
    # SIGINT interrupts a pending request, preserving its reservation; the
    # campaign catches it and saves every episode already available.
    stopping = False
    def cancel(signum, frame):
        nonlocal stopping
        if not stopping:
            stopping = True
            raise KeyboardInterrupt()
    signal.signal(signal.SIGTERM, cancel)
    signal.signal(signal.SIGINT, cancel)
    status = {'status': 'failed', 'reason': 'runner_failed'}
    worker_lock = None
    finished = threading.Event()
    try:
        if os.getppid() != args.owner_pid:
            raise EvaluationStopped('owner_disconnected')
        args.output.parent.mkdir(parents=True, exist_ok=True)
        worker_lock = (args.output.parent / '.worker.lock').open('a+')
        fcntl.flock(worker_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        def watch_owner():
            while not finished.wait(.5):
                if os.getppid() != args.owner_pid:
                    os.kill(os.getpid(), signal.SIGINT)
                    return
        threading.Thread(target=watch_owner, daemon=True).start()
        config = json.loads(sys.stdin.buffer.read(30001))
        result = run_job(config, args.output)
        status = {'status': result['status'], 'reason': next((e.get('reason') for e in reversed(result['events']) if e['kind'] == 'stopped'), None)}
    except (Exception, KeyboardInterrupt) as exc:
        status = {'status': 'stopped' if isinstance(exc, KeyboardInterrupt) else 'failed',
                  'reason': str(exc) if isinstance(exc, EvaluationStopped) else type(exc).__name__}
    finally:
        finished.set()
        args.output.mkdir(parents=True, exist_ok=True)
        write_json(args.output / 'terminal.json', status)
        if worker_lock is not None:
            worker_lock.close()
    return 0 if status['status'] == 'completed' else 2


if __name__ == '__main__':
    raise SystemExit(main())
