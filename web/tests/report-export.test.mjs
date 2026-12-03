import assert from 'node:assert/strict';
import test from 'node:test';
import { demoProjects, methodLabels } from '../lib/platform-demo.ts';
import { renderArchivedReportMarkdown } from '../lib/review-report.ts';
import { isFeaturedExample } from '../lib/project-scope.ts';

test('saved example PDF content retains every finding, evidence, and remediation', () => {
  const project = demoProjects.find((p) => p.id === 'SJS-CASE-001');
  const text = renderArchivedReportMarkdown(project);
  assert.ok(text.includes('合成检查示例'));
  assert.ok(text.includes(methodLabels.conclusion[project.conclusionBefore]));
  for (const finding of project.findings) {
    assert.ok(text.includes(finding.title), `missing finding: ${finding.id}`);
    assert.ok(text.includes(`状态：${finding.before}`));
  }
  assert.equal((text.match(/判断依据：/g) || []).length, project.findings.length);
  assert.equal((text.match(/改进建议：/g) || []).length, project.findings.length);
  assert.equal((text.match(/复测要求：/g) || []).length, project.findings.length);
  assert.ok(text.includes('结果边界'));
});

test('saved report export follows the displayed before/after selection without losing closed findings', () => {
  const project = demoProjects.find((p) => p.id === 'SJS-CASE-001');
  const text = renderArchivedReportMarkdown(project, true);
  assert.ok(text.includes('复测后（存档记录）'));
  assert.ok(text.includes(methodLabels.conclusion[project.conclusionAfter]));
  for (const finding of project.findings) {
    assert.ok(text.includes(finding.title));
    assert.ok(text.includes(`状态：${finding.after}`));
  }
});

test('curated examples do not remove historical projects from storage', () => {
  assert.deepEqual(demoProjects.filter(isFeaturedExample).map(p => p.id).sort(), ['SJS-DEMO-IDEA', 'SJS-DEMO-MATERIALS']);
  assert.ok(demoProjects.some((p) => p.id === 'SJS-CASE-003'));
});
