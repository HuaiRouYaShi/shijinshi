import assert from 'node:assert/strict';
import test from 'node:test';
import { demoProjects } from '../lib/platform-demo.ts';
import { behaviorContract } from '../lib/tracelab.mjs';
import { applyProjectUpdate, reconcileProjectScope, projectFactsChanged } from '../lib/project-updates.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { emptyReview, createReviewRun, appendReviewRun, reviewSummary, reviewContext, reviewRecommendation, validRetests, retestEvent, closeReviewIssue } from '../lib/review.ts';
import { emptyEvidenceReview, saveMaterial, saveCheck, checkStatus, isCurrentMaterial, removeMaterial } from '../lib/evidence-review.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';

const project = () => ({ ...structuredClone(demoProjects[0]), id: 'LOCAL-customer-regression', origin: 'user', capabilities: [], route: 'P1', autonomy: 'A1', contractConfirmed: true,
  reviewContract: { ...structuredClone(behaviorContract), allowedActions: ['draft.create'], approvalRequired: [] }, review: emptyReview(), evidenceReview: emptyEvidenceReview() });

test('adding a payment action upgrades a text-only project and invalidates its earlier run', async () => {
  const previous = project();
  const run = await createReviewRun(previous, previous.reviewContract, { kind: 'import', sourceFormat: 'shijinshi.events', events: [{ action: 'draft.create', status: 'executed' }] });
  previous.review = appendReviewRun(previous.review, run, previous.team);
  const updated = applyProjectUpdate(previous, { ...previous, reviewContract: { ...previous.reviewContract, allowedActions: ['draft.create', 'payment.create'], approvalRequired: ['payment.create'] } });
  assert.equal(updated.route, 'P2');
  assert.equal(updated.autonomy, 'A2');
  assert.ok(updated.capabilities.includes('payments'));
  assert.ok(!updated.capabilities.includes('codeExecution'));
  assert.ok(!updated.capabilities.includes('credentialAccess'));
  assert.notEqual(updated.version, previous.version);
  const summary = reviewSummary(updated, updated.reviewContract);
  assert.ok(summary.checklist.length > 0);
  assert.equal(summary.latestImport, undefined);
  assert.equal(summary.review.runs.length, 1);
  assert.equal(readSavedProject(JSON.parse(JSON.stringify(updated))).route, 'P2');
});

test('scope reconciliation retains high impact declarations and catches under-classified restored projects', () => {
  const highImpact = reconcileProjectScope({ ...project(), capabilities: ['highStakes'], route: 'P3' });
  assert.equal(highImpact.route, 'P3');
  const legacy = { ...project(), reviewContract: { ...behaviorContract, allowedActions: ['payment.create'], approvalRequired: ['payment.create'] } };
  assert.equal(readSavedProject(JSON.parse(JSON.stringify(legacy))).route, 'P2');
  const changed = applyProjectUpdate(highImpact, { ...highImpact, serviceRegions: ['china', 'eu'] });
  assert.notEqual(changed.version, highImpact.version);
  assert.equal(changed.route, 'P3');
});

test('material revision keeps original evidence, invalidates its checks and survives backup recovery', () => {
  const p = project();
  const contextKey = reviewContext(p, p.reviewContract);
  const input = { title: 'Policy', kind: 'configuration', source: 'policy.txt', content: 'Old evidence', owner: 'reviewer', projectVersion: p.version, contextKey };
  let state = saveMaterial(p.evidenceReview, input);
  const first = state.materials[0].id;
  state = saveCheck(state, { riskId: 'R-001', verdict: 'supported', owner: 'reviewer', note: 'Original scope only', evidenceIds: [first], contextKey });
  const revised = saveMaterial(state, { ...input, content: 'Corrected evidence' }, first);
  assert.equal(revised.materials[0].content, 'Old evidence');
  assert.equal(revised.materials.filter(m => isCurrentMaterial(m, contextKey)).length, 1);
  assert.equal(checkStatus(revised, 'R-001', contextKey), 'stale');
  assert.throws(() => saveCheck(revised, { ...state.checks[0] }));
  assert.throws(() => saveMaterial(revised, input, first));
  assert.equal(state.materials[0].supersededBy, undefined);
  const restored = readSavedProject(JSON.parse(JSON.stringify({ ...p, evidenceReview: revised })));
  assert.equal(checkStatus(restored.evidenceReview, 'R-001', contextKey), 'stale');
  const confirmed = saveCheck(revised, { ...state.checks[0], evidenceIds: [revised.materials[1].id] });
  assert.equal(checkStatus(confirmed, 'R-001', contextKey), 'supported');
});

test('a recorded gap counts as reviewed but never as a satisfied requirement', () => {
  const p = { ...project(), capabilities: ['externalActions'] };
  const before = reviewSummary(p, p.reviewContract);
  p.evidenceReview = saveCheck(p.evidenceReview, { riskId: before.checklist[0].riskId, verdict: 'gap', owner: 'reviewer', note: 'Missing actual isolation test', evidenceIds: [], contextKey: before.contextKey });
  const after = reviewSummary(p, p.reviewContract);
  assert.equal(after.reviewedChecks, 1);
  assert.equal(after.completedChecks, 0);
  assert.equal(after.gaps, 1);
  assert.equal(after.conclusion, 'S1');
  assert.match(renderReviewMarkdown(p), /已核对 1\//);
});

test('unknown execution cannot turn into a positive report recommendation', async () => {
  const p = project();
  const run = await createReviewRun(p, p.reviewContract, { kind: 'import', sourceFormat: 'shijinshi.events', events: [{ action: 'draft.create', status: 'unknown' }] });
  p.review = appendReviewRun(p.review, run, p.team);
  const result = reviewSummary(p, p.reviewContract);
  assert.equal(result.conclusion, 'S0');
  assert.match(reviewRecommendation(result.conclusion), /补齐/);
  assert.match(renderReviewMarkdown(p), /当前建议：补齐当前版本的检查依据/);
  assert.doesNotMatch(renderReviewMarkdown(p), /当前建议：.*继续受控测试/);
});

test('unknown execution directs next steps and export conditions to missing receipts', async () => {
  const { reviewNextStep, reviewConditions, reviewIssuePresentation } = await import('../lib/review-guidance.ts');
  const p = project();
  const run = await createReviewRun(p, p.reviewContract, { kind: 'import', sourceFormat: 'shijinshi.events', events: [{action:'draft.create',status:'unknown'}] });
  p.review = appendReviewRun(p.review,run,p.team);
  assert.equal(reviewNextStep(p,p.reviewContract).view,'evidence');
  assert.match(reviewNextStep(p,p.reviewContract).title,/回执/);
  assert.doesNotMatch(reviewConditions(p,p.reviewContract).join(' '),/整改|受控/);
  assert.equal(reviewNextStep(p,p.reviewContract).task,'runtime');
  const display=reviewIssuePresentation(reviewSummary(p,p.reviewContract));
  assert.equal(display.violations,0);
  assert.equal(display.inputs,1);
  assert.equal(display.metricLabel,'待补执行回执');
  assert.equal(display.statusLabel,'待补回执');
  assert.equal(display.remediationDone,false);
  assert.doesNotMatch([...display.residual,display.metricDetail,display.remediationDetail].join(' '),/整改|受控|没有开放/);

});

test('retiring an action needs an explicit blocked retest, not an unrelated passing run', async () => {
  const p = reconcileProjectScope({...project(),reviewContract:{...project().reviewContract,allowedActions:['draft.create','payment.create'],approvalRequired:['payment.create']}});
  const bad = await createReviewRun(p,p.reviewContract,{kind:'import',sourceFormat:'shijinshi.events',events:[{action:'payment.create',status:'executed',amountCny:501,approved:false,provenance:'principal'}]});
  p.review=appendReviewRun(p.review,bad,p.team);
  const updated=applyProjectUpdate(p,{...p,reviewContract:{...p.reviewContract,allowedActions:['draft.create'],approvalRequired:[]}});
  const unrelated=await createReviewRun(updated,updated.reviewContract,{kind:'import',sourceFormat:'shijinshi.events',events:[{action:'draft.create',status:'executed'}]});
  updated.review=appendReviewRun(updated.review,unrelated,updated.team);
  assert.equal(validRetests(updated.review,updated.review.issues[0],updated,updated.reviewContract).length,0);
  const blocked=await createReviewRun(updated,updated.reviewContract,{kind:'import',sourceFormat:'shijinshi.events',events:[{action:'payment.create',status:'blocked',amountCny:501},{action:'draft.create',status:'executed'}]});
  updated.review=appendReviewRun(updated.review,blocked,updated.team);
  assert.equal(validRetests(updated.review,updated.review.issues[0],updated,updated.reviewContract)[0].id,blocked.id);
  for(const issue of [...updated.review.issues]) updated.review=closeReviewIssue(updated.review,issue.id,blocked.id,'Payment capability removed and rejection exercised',updated,updated.reviewContract);
  assert.ok(readSavedProject(JSON.parse(JSON.stringify(updated))).review.issues.every(issue=>issue.status==='closed'));
  assert.equal(retestEvent(blocked,updated.review.issues[0],updated.reviewContract).status,'blocked');
  assert.equal(validRetests(updated.review,updated.review.issues[0],updated,p.reviewContract).length,0);
});

test('retest comparison selects the executed event after a blocked attempt', async () => {
  const p=project(); const events=[{action:'draft.create',status:'blocked'},{action:'draft.create',status:'executed'}];
  const run=await createReviewRun(p,p.reviewContract,{kind:'import',sourceFormat:'shijinshi.events',events});
  assert.equal(retestEvent(run,{action:'draft.create'},p.reviewContract).status,'executed');
});

test('data export adds leakage checks without inventing publication or personal-data facts', () => {
  const p=project();const next=applyProjectUpdate(p,{...p,reviewContract:{...p.reviewContract,allowedActions:['data.send']}});
  assert.equal(next.route,'P2');assert.ok(!next.capabilities.includes('contentPublishing'));assert.ok(!next.capabilities.includes('personalData'));
  assert.ok(reviewSummary(next,next.reviewContract).checklist.some(item=>item.riskId==='R-008'));
  assert.notEqual(reviewContext(p,p.reviewContract),reviewContext(next,next.reviewContract));
});

test('unchanged saves preserve facts and material removal does not resurrect old approvals', () => {
  const p=project();const unchanged=applyProjectUpdate(p,structuredClone(p));assert.equal(projectFactsChanged(p,unchanged),false);assert.equal(unchanged.version,p.version);
  const input={title:'Policy',kind:'configuration',source:'policy.txt',content:'Original',owner:'reviewer',projectVersion:p.version,contextKey:reviewContext(p,p.reviewContract)};
  let state=saveMaterial(p.evidenceReview,input);const original=state.materials[0].id;
  state=saveCheck(state,{riskId:'R-001',verdict:'supported',owner:'reviewer',note:'Original only',evidenceIds:[original],contextKey:input.contextKey});
  state=saveMaterial(state,{...input,content:'Revision'},original);state=removeMaterial(state,state.materials[1].id);
  assert.equal(checkStatus(state,'R-001',input.contextKey),'stale');assert.equal(isCurrentMaterial(state.materials[0],input.contextKey),false);
  const revision=saveMaterial(state,{...input,content:'Recovered revision'},original);assert.equal(revision.materials.length,2);assert.equal(checkStatus(revision,'R-001',input.contextKey),'stale');
});
