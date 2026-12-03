import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIdeaProject, ideaInputError, ideaQuestions, restoreIdeaAnswers } from '../lib/idea-intake.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { customerReport } from '../lib/customer-report.ts';
import { modelContext, modelEvidence } from '../lib/model-review.ts';
import { projectDiscovery } from '../lib/project-discovery.ts';
import { projectContract } from '../lib/project-contract.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';

const fields={name:'',owner:'',summary:'我想做一个帮我整理资料的助手。',users:''};
test('a single sentence can be saved and reported without a name, permissions, documents or model call',()=>{
  assert.equal(ideaInputError(fields.summary),'');
  assert.ok(ideaInputError('  '));
  const p=buildIdeaProject(fields);
  assert.ok(readSavedProject(JSON.parse(JSON.stringify(p))));
  assert.equal(p.useCase,fields.summary);
  assert.equal(customerReport(p).basis,'idea');
  assert.equal(customerReport(p).materials.length,0);
  assert.deepEqual(p.capabilities,[]);
  assert.deepEqual(p.actions,[]);
  assert.deepEqual(p.serviceRegions,['other']);
  assert.equal(p.contractConfirmed,undefined);
  assert.deepEqual(p.modelReview,{records:[],answers:[]});
  assert.ok(modelEvidence(p).every(e=>e.kind==='statement'));
  const report=renderReviewMarkdown(p);
  assert.ok(report.includes(fields.summary));
  for(const q of ideaQuestions)assert.ok(report.includes(q.question));
  assert.match(report,/尚未回答，保留待确认/);
  assert.doesNotMatch(report,/README/);
});

test('supplemental answers survive backup, broaden questions without granting permission, and appear in the basic report',()=>{
  const answers={data:'会长期保存客户资料。',actions:'它会自动删除数据。',uncertainty:'拿不准时交给人来核对。'};
  const p=readSavedProject(JSON.parse(JSON.stringify(buildIdeaProject(fields,answers))));
  assert.ok(p);
  const signals=projectDiscovery(p).omissions;
  for(const capability of ['longMemory','personalData','irreversibleActions'])assert.ok(signals.some(s=>s.capability===capability&&!s.declared));
  const deletion=signals.find(s=>s.capability==='irreversibleActions');
  assert.equal(deletion.evidence.source,'补充回答');
  assert.ok(answers.actions.includes(deletion.evidence.quote));
  assert.deepEqual(p.capabilities,[]);
  assert.ok(!projectContract(p).allowedActions.includes('data.delete'));
  const report=renderReviewMarkdown(p);
  for(const value of Object.values(answers))assert.ok(report.includes(value));
  assert.equal(p.useCase,fields.summary,'answers must not rewrite the original idea');
  assert.notEqual(modelContext(p),modelContext(buildIdeaProject(fields)));
});

test('explicit non-execution answers do not create an affirmative deletion signal',()=>{
  const p=buildIdeaProject(fields,{actions:'第一版不会删除数据，只提出整理建议。'});
  assert.ok(!projectDiscovery(p).omissions.some(s=>s.capability==='irreversibleActions'));
  assert.deepEqual(restoreIdeaAnswers({actions:'尚未确定',data:123,other:'discard'}),{actions:'尚未确定'});
});
