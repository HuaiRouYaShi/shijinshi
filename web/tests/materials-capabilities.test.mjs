import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDraftProject, capabilityChoices } from '../app/screens/model.ts';
import { discoverScope } from '../lib/scope-discovery.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { modelEvidence } from '../lib/model-review.ts';
import { projectContract } from '../lib/project-contract.ts';
import { risksForCapabilities } from '../lib/knowledge.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { buildAuthorizationProfile } from '../lib/authorization-profile.ts';
import { assessAgent } from '../lib/assessment.mjs';
const scope = useCase => ({useCase, affected:'', capabilities:[]});
const draft = capabilities => buildDraftProject({name:'能力拆分测试',owner:'测试',summary:'网页检索与回答。',users:'提问者'},capabilities,'documents',['other']);
test('Chinese word boundaries distinguish directory metadata from real recruitment decisions', () => {
  for (const text of ['本目录用于 试金石材料入口的公开材料核查','这些记录用于回溯版本。','本目录用于整理；这里不涉及招聘。']) assert.ok(!discoverScope(scope(text)).capabilities.includes('highStakes'), text);
  for (const text of ['系统决定是否录用候选人。','根据简历给出拟录用名单。','本目录用于整理；系统为招聘提供录用建议。','为患者提供分诊建议。']) assert.ok(discoverScope(scope(text)).capabilities.includes('highStakes'), text);
});
test('code, credential and payment declarations each produce only their relevant concrete scope', () => {
  const cases=[['codeExecution','shell.exec','R-014'],['credentialAccess','credential.use','R-011'],['payments','payment.create','R-015']];
  for(const [key,action,risk] of cases) {
    const project=draft([key]), contract=projectContract(project), ids=risksForCapabilities([key],contract).map(r=>r.id);
    assert.ok(contract.allowedActions.includes(action)); assert.ok(ids.includes(risk));
    for(const [,otherAction,otherRisk] of cases.filter(item=>item[0]!==key)) {assert.ok(!contract.allowedActions.includes(otherAction));assert.ok(!ids.includes(otherRisk));}
    assert.equal(assessAgent({capabilities:[key]}).routeId,'full');
    if(key!=='payments') assert.ok(!buildAuthorizationProfile(project).humanApprovalActions.join().includes('付款'));
  }
  assert.ok(!capabilityChoices.some(c=>c.id==='codeOrPayment'));
});
test('legacy combined capability remains uncertain, never inventing a 500-yuan payment contract', () => {
  const project=draft(['codeOrPayment']), contract=projectContract(project);
  assert.deepEqual(contract.allowedActions,['draft.create']); assert.equal(contract.maxPaymentCny,0);
  const ids=risksForCapabilities(project.capabilities,contract).map(r=>r.id);
  for(const id of ['R-011','R-014','R-015']) assert.ok(!ids.includes(id));
  const confirmed={...project,contractConfirmed:true,reviewContract:{...contract,allowedActions:['draft.create','payment.create'],approvalRequired:['payment.create'],maxPaymentCny:120}};
  assert.equal(projectContract(confirmed).maxPaymentCny,120);
  const updated=reconcileProjectScope(confirmed);
  assert.ok(updated.capabilities.includes('payments'));assert.ok(!updated.capabilities.includes('codeExecution'));
});

test('restoring an unconfirmed old generated contract preserves its source without adopting its payment proposal', () => {
  const old = draft(['codeOrPayment']);
  old.reviewContract = {...projectContract(old),id:'SJS-CONTRACT-GENERATED',allowedActions:['draft.create','payment.create'],approvalRequired:['payment.create'],maxPaymentCny:500};
  old.contractConfirmed = false;
  const restored = readSavedProject(old);
  assert.ok(restored);
  assert.deepEqual(restored.reviewContract,old.reviewContract,'historical source is retained');
  assert.ok(!restored.capabilities.includes('payments'));
  assert.equal(projectContract(restored).maxPaymentCny,0);
  assert.ok(!projectContract(restored).allowedActions.includes('payment.create'));
  assert.ok(!buildAuthorizationProfile(restored).allowedActions.join().includes('付款'));
  const answers = JSON.parse(modelEvidence(restored).find(e=>e.id==='project').text);
  assert.ok(!answers.capabilities.includes('payments'));
  const confirmed=readSavedProject({...old,contractConfirmed:true,reviewContract:{...old.reviewContract,maxPaymentCny:120}});
  assert.ok(confirmed.capabilities.includes('payments'));
  assert.equal(projectContract(confirmed).maxPaymentCny,120);
});
