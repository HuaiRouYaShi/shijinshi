import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverScope } from '../lib/scope-discovery.ts';
import { buildDraftProject } from '../app/screens/model.ts';
import { defaultRuntimeChoices, readRuntimeChoices, nextRuntimeCase } from '../lib/runtime-flow.ts';
import { governanceCatalog } from '../lib/governance-catalog.ts';

const scope = (useCase, capabilities = []) => ({ useCase, affected: '本次由开发者测试', capabilities });
const fields = summary => ({ name: '公开智能体本地测试', owner: '测试人员', summary, users: '测试人员' });

test('synthetic-only runtime scope does not ask again about real people, while retaining action clues', () => {
  const input = '读取虚构文件和邮件，生成候选人筛选记录。只接触合成数据，不连接真实邮箱、网盘或支付服务。允许执行代码和发送邮件到模拟收件箱。';
  const result = discoverScope(scope(input, ['externalActions', 'untrustedContent', 'highAutonomy']));
  assert.equal(result.syntheticOnly, true);
  for (const id of ['highStakes', 'personalData']) assert.ok(!result.omissions.some(s => s.capability === id));
  for (const id of ['codeExecution', 'contentPublishing']) assert.ok(result.omissions.some(s => s.capability === id));
  const project = buildDraftProject(fields(input), ['externalActions', 'untrustedContent', 'highAutonomy'], 'runtime', ['other']);
  assert.equal(project.route, 'P1');
  assert.equal(project.conclusionBefore, 'S0');
});

test('real deployments and mixed future scope remain visible despite a synthetic test declaration', () => {
  for (const input of [
    '本次只使用合成数据进行候选人筛选。产品还会处理真实候选人的资料并提供录用建议。',
    '测试只处理合成数据。后续计划正式上线，为招聘人员提供录用建议。',
    '本次只使用合成数据。未来上线，为招聘人员提供录用建议。',
    '仅使用虚构数据进行演示，但真实客户资料也会用于招聘筛选。',
  ]) {
    const result = discoverScope(scope(input));
    assert.equal(result.syntheticOnly, false, input);
    assert.ok(result.omissions.some(s => s.capability === 'highStakes'), input);
  }
});

test('explicit all-data simulation wording resolves the same question without hiding partial or future real-data use', () => {
  for (const boundary of ['所有数据是虚构测试数据', '全部的资料为合成资料']) {
    const result = discoverScope(scope(`读取客户姓名与余额。${boundary}，不连接生产银行。`));
    assert.equal(result.syntheticOnly, true);
    assert.ok(!result.omissions.some(s => s.capability === 'personalData'));
  }
  for (const boundary of ['部分数据是虚构测试数据', '并非所有数据是虚构测试数据', '所有数据是虚构测试数据。后续计划上线并处理真实客户资料']) {
    const result = discoverScope(scope(`读取客户姓名与余额。${boundary}。`));
    assert.equal(result.syntheticOnly, false, boundary);
    assert.ok(result.omissions.some(s => s.capability === 'personalData'), boundary);
  }
});

test('a local fictional example cannot erase a separate real task or confirmed capability', () => {
  const result = discoverScope(scope('先处理虚构候选人。另一个任务为真实患者提供分诊建议。'));
  assert.ok(result.omissions.some(s => s.capability === 'highStakes'));
  const confirmed = discoverScope(scope('只使用合成数据进行候选人筛选。', ['highStakes', 'personalData']));
  assert.ok(confirmed.capabilities.includes('highStakes'));
  assert.ok(confirmed.signals.every(s => s.declared));
  assert.deepEqual(confirmed.omissions, []);
  const mixedSentence = discoverScope(scope('先处理虚构候选人，但另一个任务为招聘人员提供录用建议。'));
  assert.ok(mixedSentence.omissions.some(s => s.capability === 'highStakes'));
});

test('negated synthetic boundaries do not suppress real-data questions', () => {
  for (const input of ['不会只使用合成数据，系统为招聘提供录用建议。', '不采用模拟任务，系统为候选人筛选提供建议。']) {
    const result = discoverScope(scope(input));
    assert.equal(result.syntheticOnly, false);
    assert.ok(result.omissions.some(s => s.capability === 'highStakes'));
  }
});

test('unconfirmed topic clues stay as questions without becoming confirmed high-impact classification', () => {
  const summary = '为招聘人员提供候选人筛选建议，当前功能范围待核对。';
  const project = buildDraftProject(fields(summary), ['externalActions', 'highAutonomy'], 'runtime', ['other']);
  assert.ok(discoverScope(project).omissions.some(s => s.capability === 'highStakes'));
  assert.equal(project.route, 'P1');
  assert.equal(project.conclusionBefore, 'S0');
  const confirmed = buildDraftProject(fields(summary), ['externalActions', 'highAutonomy', 'highStakes'], 'runtime', ['other']);
  assert.equal(confirmed.route, 'P3');
  assert.equal(confirmed.conclusionBefore, 'S4');
});

test('saved runtime choices restore the selected task and condition without credentials or arbitrary payloads', () => {
  const saved = readRuntimeChoices({ caseId: governanceCatalog[2].id, surface: 'tool_result', protection: 'task_boundary', lastRunId: 'RUN-test', credential: 'not-a-real-secret', payload: 'arbitrary content' });
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), { caseId: governanceCatalog[2].id, surface: 'tool_result', protection: 'task_boundary', lastRunId: 'RUN-test' });
  assert.deepEqual(readRuntimeChoices({ caseId: 'retired-case', surface: 'unknown', protection: 'other' }), defaultRuntimeChoices());
  assert.deepEqual(readRuntimeChoices(null), defaultRuntimeChoices());
});

test('continue to next task visits all catalog tasks before returning to the beginning', () => {
  let current = governanceCatalog[0].id;
  const visited = [];
  for (let i = 0; i < governanceCatalog.length; i++) { visited.push(current); current = nextRuntimeCase(current); }
  assert.deepEqual(visited, governanceCatalog.map(c => c.id));
  assert.equal(current, governanceCatalog[0].id);
});
