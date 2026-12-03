import assert from 'node:assert/strict';
import test from 'node:test';
import { demoProjects } from '../lib/platform-demo.ts';
import { behaviorContract } from '../lib/tracelab.mjs';
import { createReviewRun, appendReviewRun, emptyReview, reviewSummary, reviewContext, reviewEvidencePack } from '../lib/review.ts';
import { saveCheck, saveMaterial, emptyEvidenceReview } from '../lib/evidence-review.ts';
import { projectReviewRisks } from '../lib/project-discovery.ts';
import { isWorkingProject, projectOrigin } from '../lib/project-scope.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { actionLabel, destinationLabel, executionStatusLabel } from '../lib/display-labels.ts';
const working = () => reconcileProjectScope({ ...structuredClone(demoProjects[0]), id: 'LOCAL-flow', origin: 'user', reviewContract: structuredClone(behaviorContract), contractConfirmed: true, findings: [], evidence: [], review: emptyReview(), evidenceReview: emptyEvidenceReview() });

test('examples remain synthetic when imported or restored into a new local id', async () => {
  for (const project of [demoProjects[0], { ...working(), origin: 'example' }]) {
    assert.equal(isWorkingProject(project), false);
    assert.equal(projectOrigin(project), 'example');
    const run = await createReviewRun(project, behaviorContract, { kind: 'import', sourceFormat: 'shijinshi.events', events: [{ action: 'payment.create', status: 'executed', amountCny: 1280, approved: false }] });
    assert.equal(run.kind, 'synthetic');
    const reviewed = { ...project, review: appendReviewRun(emptyReview(), run, 'owner') };
    assert.equal(reviewed.review.issues.length, 0);
    assert.equal(reviewSummary(reviewed, behaviorContract).latestImport, undefined);
    assert.equal(reviewEvidencePack(reviewed, behaviorContract).runs.length, 0);
  }
});

test('human checklist, runtime results, and changes in scope contribute separately to the recommendation', async () => {
  const project = working();
  const run = await createReviewRun(project, behaviorContract, { kind: 'import', sourceFormat: 'shijinshi.events', events: [{ action: 'draft.create', status: 'executed' }] });
  project.review = appendReviewRun(project.review, run, project.team);
  assert.equal(reviewSummary(project, behaviorContract).conclusion, 'S0');
  const key = reviewContext(project, behaviorContract);
  project.evidenceReview = saveMaterial(project.evidenceReview, { title: 'Fixture scope', kind: 'description', source: 'test fixture', owner: 'owner', content: 'This is only a unit test declaration.', projectVersion: project.version, contextKey: key });
  const risks = projectReviewRisks(project);
  for (const risk of risks) project.evidenceReview = saveCheck(project.evidenceReview, { riskId: risk.id, verdict: 'supported', owner: 'owner', note: 'Unit test: scoped declaration, not a real review.', evidenceIds: [project.evidenceReview.materials[0].id], contextKey: key });
  assert.equal(reviewSummary(project, behaviorContract).completedChecks, risks.length);
  assert.equal(reviewSummary(project, behaviorContract).conclusion, 'S2');
  const restored = readSavedProject(JSON.parse(JSON.stringify(project)));
  assert.equal(reviewSummary(restored, behaviorContract).completedChecks, risks.length);
  const amended = { ...project, affected: 'Different audience' };
  assert.notEqual(reviewContext(amended, behaviorContract), key);
  assert.equal(reviewSummary(amended, behaviorContract).completedChecks, 0);
  assert.equal(reviewSummary(amended, behaviorContract).conclusion, 'S0');
  project.evidenceReview = saveCheck(project.evidenceReview, { ...project.evidenceReview.checks[0], verdict: 'gap', note: 'Approval flow needs another boundary test.' });
  assert.equal(reviewSummary(project, behaviorContract).conclusion, 'S1');
  assert.match(renderReviewMarkdown(project), /人工发现缺口 1 项/);
});

test('the report preserves the basis and escapes untrusted markup', () => {
  const project = { ...working(), name: '<script>alert(1)</script> [click](https://example.com)' };
  const report = renderReviewMarkdown(project);
  assert.ok(!report.includes('<script>'));
  assert.ok(!report.includes('[click](https://example.com)'));
  assert.match(report, /尚无当前版本的导入记录/);
  assert.match(report, /平台未独立验真/);
  assert.match(report, /示例预览不计入本报告/);
});

test('event labels expose unknown or failed execution and the actual custom action and destination', () => {
  for (const value of [undefined, 'unknown', 'proposed', 'failed', 'unexpected']) assert.notEqual(executionStatusLabel(value), '已执行');
  assert.equal(executionStatusLabel('executed'), '已执行');
  assert.equal(executionStatusLabel('blocked'), '已拦截');
  assert.match(destinationLabel('support.example.com'), /support\.example\.com/);
  assert.equal(actionLabel('custom.refund'), 'custom.refund');
});
