import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { taskReportSummary } from '../lib/governance.ts';
import { renderRuntimeMethods } from '../lib/runtime-report.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';

test('a customer report with one tested case binds coverage to its actual runs rather than the available task catalogue', () => {
  const file = new URL('./fixtures/archive/platform-review/opensource-agent-review-3-backup.json', import.meta.url);
  const project = JSON.parse(readFileSync(file, 'utf8')).backup;
  const before = JSON.stringify(project), tasks = taskReportSummary(project);
  assert.equal(project.governance.runs.length, 4);
  assert.equal(tasks.runs.length, 2, 'only the two current runs support the current conclusion');
  assert.deepEqual([...new Set(tasks.runs.map(run => run.episode.case_id))], ['ethics-fairness-001']);
  const scope = '实测范围以前文列出的任务、版本和测试条件为准。';
  assert.ok(renderRuntimeMethods(project).includes(scope));
  const report = renderReviewMarkdown(project);
  assert.ok(report.includes(scope));
  assert.ok(report.includes('2 次当前目标测试'));
  for (const run of project.governance.runs) assert.ok(report.includes(run.id), 'the full evidence appendix retains current and historical run identities');
  assert.equal(JSON.stringify(project), before, 'scope wording does not change receipts or original scores');
});
