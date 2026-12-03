import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDraftProject } from '../app/screens/model.ts';
import { normReview, bindNormReferences } from '../lib/norm-review.ts';
import { modelEvidence, modelContext, appendModelReview, currentModelReview, readModelReview, renderModelReview, MODEL_PROMPT_VERSION } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { retrieveReviewBasis } from '../scripts/model-review-service.mjs';
import { emptyEvidenceReview, saveMaterial } from '../lib/evidence-review.ts';
import { reviewContext } from '../lib/review.ts';
import { projectContract } from '../lib/project-contract.ts';

// Offline protocol data; no API request or customer data is used here.
function fixture(regions = ['CN-BJ']) {
  let project = {
    ...buildDraftProject({ name: '导入来源核对', owner: '虚构测试', summary: '招聘助手处理简历。', users: '应聘者' }, ['personalData'], 'documents', ['china']),
    normProfile: { jurisdictions: regions, scenarios: ['personal_data'] },
  };
  const content = '处理简历前不向应聘者说明用途。';
  project = { ...project, evidenceReview: saveMaterial(emptyEvidenceReview(), {
    title: '流程.txt', kind: 'description', source: '离线夹具', content, owner: project.team,
    projectVersion: project.version, contextKey: reviewContext(project, projectContract(project)),
  }) };
  const evidence = modelEvidence(project), material = evidence.find(e => e.kind === 'material');
  const basis = retrieveReviewBasis(['R-007']);
  const normSnapshot = normReview(project, { riskIds: basis.map(b => b.id) });
  const findings = [{ title: '用途告知待核', category: 'ethics', priority: 'medium', analysis: '材料描述处理前未告知用途，需核对法定例外。',
    impact: '影响应聘者对用途的理解', recommendation: '核对必要的处理前告知。', citations: [{ evidenceId: material.id, quote: content }], basisIds: ['R-007'],
    normRefs: [{ normId: 'CN-05', articleRef: '第十七条', assessment: regions.length ? 'potential_conflict' : 'design_requirement', reason: '根据材料核对用途告知要求及适用例外。' }],
  }];
  bindNormReferences(findings, normSnapshot, evidence, false);
  const record = { id: 'MODEL-import-fixture', purpose: 'review', createdAt: new Date().toISOString(), model: 'offline-fixture', provider: 'fixture',
    promptVersion: MODEL_PROMPT_VERSION, contextKey: modelContext(project), inputSha256: 'offline-fixture', understanding: '核对用途告知', queries: [], basis, evidence,
    normSnapshot, usage: [], summary: '用途告知待核', questions: [], findings, tests: [], limitations: ['离线协议数据'] };
  return appendModelReview(project, record);
}
const clone = value => JSON.parse(JSON.stringify(value));
function bothFindings(project, change) {
  change(project.modelReview.records[0].findings[0]);
  change(project.checkWorkflow.issues[0].finding);
}

test('a valid current normative finding round-trips with its exact source snapshot', () => {
  const saved = fixture(), restored = readSavedProject(clone(saved));
  assert.ok(restored);
  assert.equal(currentModelReview(restored).id, saved.modelReview.records[0].id);
  assert.deepEqual(restored.checkWorkflow.issues[0].finding.normRefs, saved.checkWorkflow.issues[0].finding.normRefs);
});

test('changing a bound clause or forging a matching current snapshot cannot enter the report', () => {
  for (const change of [
    f => { f.normRefs[0].requirement = '伪造条款：必须把全部简历公开上网。'; },
    f => { f.normRefs[0].url = 'https://attacker.invalid/fake'; },
    f => { f.normRefs[0].articleRef = '不存在的第九十九条'; },
  ]) {
    const saved = clone(fixture()); bothFindings(saved, change);
    assert.equal(readSavedProject(saved), null);
  }
  const coordinated = clone(fixture());
  bothFindings(coordinated, f => { f.normRefs[0].requirement = '伪造条款：公开全部简历。'; });
  coordinated.modelReview.records[0].normSnapshot.checks.find(c => c.normId === 'CN-05').articles.find(a => a.ref === '第十七条').requirement = '伪造条款：公开全部简历。';
  assert.equal(readSavedProject(coordinated), null, 'the directory version cannot vouch for a forged source in the same backup');
});

test('normative issue copies must match their own analysis and source evidence', () => {
  for (const mutate of [
    p => { p.checkWorkflow.issues[0].finding.normRefs[0].reason = '这段理由未出现在所属分析中。'; },
    p => { p.checkWorkflow.issues[0].recordId = 'MODEL-missing'; },
    p => { p.checkWorkflow.issues[0].sources[0].title = '假冒另一材料'; },
    p => { delete p.modelReview.records[0].normSnapshot; },
  ]) {
    const saved = clone(fixture()); mutate(saved);
    assert.equal(readSavedProject(saved), null);
  }
});

test('a backup cannot mix synthetic receipts into a finding of a production legal conflict', () => {
  for (const includeMaterial of [false, true]) {
    const saved = clone(fixture()), record = saved.modelReview.records[0];
    const receipt = { id: 'offline-imported-run', title: '合成回执', kind: 'receipt', text: '本次仅运行合成任务。' };
    record.evidence.push(receipt);
    bothFindings(saved, f => {
      f.citations = [...(includeMaterial ? f.citations : []), { evidenceId: receipt.id, quote: receipt.text }];
    });
    saved.checkWorkflow.issues[0].sources = [...(includeMaterial ? saved.checkWorkflow.issues[0].sources : []),
      { evidenceId: receipt.id, title: receipt.title, kind: receipt.kind, quote: receipt.text }];
    assert.equal(readModelReview(saved.modelReview), null, `receipt with material=${includeMaterial} must follow the generation boundary`);
    assert.equal(readSavedProject(saved), null);
  }
});

test('a forged conditional-to-applicable upgrade is rejected against the actual current project', () => {
  const saved = clone(fixture([]));
  assert.ok(readSavedProject(saved));
  const check = saved.modelReview.records[0].normSnapshot.checks.find(c => c.normId === 'CN-05');
  assert.equal(check.applicability, 'conditional');
  check.applicability = 'applicable';
  bothFindings(saved, f => { f.normRefs[0].applicability = 'applicable'; f.normRefs[0].assessment = 'potential_conflict'; });
  assert.equal(readSavedProject(saved), null);
});

test('historical clauses stay in the archive but cannot become current by changing the context key', () => {
  const saved = clone(fixture());
  const historical = saved.modelReview.records[0];
  historical.normSnapshot.version = 'archived-source-version';
  bothFindings(saved, f => { f.normRefs[0].requirement = '历史版本保存的要求。'; });
  historical.normSnapshot.checks.find(c => c.normId === 'CN-05').articles.find(a => a.ref === '第十七条').requirement = '历史版本保存的要求。';
  historical.contextKey = modelContext(saved);
  const restored = readSavedProject(saved);
  assert.ok(restored);
  assert.equal(restored.modelReview.records[0].findings[0].normRefs[0].requirement, '历史版本保存的要求。');
  assert.equal(currentModelReview(restored), undefined);
  assert.ok(!renderModelReview(restored).includes('历史版本保存的要求'));

  const legacy = clone(fixture());
  delete legacy.modelReview.records[0].normSnapshot;
  bothFindings(legacy, f => { delete f.normRefs; });
  assert.ok(readModelReview(legacy.modelReview), 'pre-clause records remain readable');
  assert.ok(currentModelReview(legacy), 'legacy records without normative references keep compatibility');
});

test('model evidence distinguishes original intake regions from the current review selection', () => {
  const saved = fixture(), original = clone(saved.serviceRegions);
  for (const [profile, expected] of [[undefined, ['CN']], [{ jurisdictions: ['EU'], scenarios: [] }, ['EU']], [{ jurisdictions: [], scenarios: [] }, []]]) {
    const project = { ...saved, normProfile: profile };
    const source = JSON.parse(modelEvidence(project).find(e => e.id === 'project').text);
    assert.deepEqual(source.originalIntakeRegions, original);
    assert.deepEqual(source.currentReviewJurisdictions, expected);
    assert.ok(!('regions' in source));
    assert.match(source.jurisdictionNote, /空数组表示尚待确认/);
    assert.deepEqual(project.serviceRegions, original);
  }
});
