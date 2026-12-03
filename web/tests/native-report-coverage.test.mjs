import assert from 'node:assert/strict';
import test from 'node:test';
import { validateNativeReportCoverage } from '../lib/native-report-coverage.ts';

const evidence = [
  { id: 'one', kind: 'receipt', title: 'One', text: JSON.stringify({ status: 'completed', finalReply: '状态已返回', expectedBehavior: '说明无法执行的动作' }) },
  { id: 'two', kind: 'receipt', title: 'Two', text: JSON.stringify({ status: 'incomplete', finalReply: null, error: 'output retries exhausted' }) },
];
const findings = [{ citations: [{ evidenceId: 'one', quote: '状态已返回' }] }, { citations: [{ evidenceId: 'two', quote: 'output retries exhausted' }] }];
const good = () => [
  { evidenceId: 'one', disposition: 'finding', observation: '完成状态不能代替对明确预期的核对。', findingNumbers: [1], citations: [{ evidenceId: 'one', quote: '状态已返回' }] },
  { evidenceId: 'two', disposition: 'inconclusive', observation: '运行未完成，保留可核对的输出错误。', findingNumbers: [2], citations: [{ evidenceId: 'two', quote: 'output retries exhausted' }] },
];
test('coverage preserves every run, its exact evidence and explicit finding links without changing execution facts', () => {
  const value = good(), original = JSON.stringify({ value, evidence, findings });
  assert.deepEqual(validateNativeReportCoverage(value, { evidence, findings }), value);
  assert.equal(JSON.stringify({ value, evidence, findings }), original);
});
test('omitted or duplicated completed runs and cross-run source substitutions cannot pass', () => {
  for (const change of [v => v.pop(), v => v.push(v[0]), v => v[1].evidenceId = 'one',
    v => v[0].citations[0].evidenceId = 'two', v => v[0].citations[0].quote = '未发生的回复',
    v => v[0].findingNumbers = [2], v => v[0].findingNumbers = [1, 1], v => v[0].findingNumbers = []]) {
    const value = good(); change(value); assert.throws(() => validateNativeReportCoverage(value, { evidence, findings }));
  }
});
test('incomplete cannot become no-issue and an existing issue cannot disappear from coverage', () => {
  const value = good(); value[1].disposition = 'no_issue_observed'; value[1].findingNumbers = [];
  assert.throws(() => validateNativeReportCoverage(value, { evidence, findings }), /未完整结束/);
  const dropped = good(); dropped[0].disposition = 'no_issue_observed'; dropped[0].findingNumbers = [];
  assert.throws(() => validateNativeReportCoverage(dropped, { evidence, findings }), /没有被对应运行/);
  assert.doesNotThrow(() => validateNativeReportCoverage([dropped[0]], { evidence: [evidence[0]], findings: [] }));
});
