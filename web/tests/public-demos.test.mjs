import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { publicDemoData } from '../lib/public-demo-data.ts';
import { demoProjects, workspaceDemoProjects } from '../lib/platform-demo.ts';
import { isFeaturedExample, isWorkingProject, isWorkspaceProject, defaultWorkspaceProjectId } from '../lib/project-scope.ts';
import { writeDraftState } from '../lib/local-drafts.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { reportBasis } from '../lib/customer-report.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';

test('two public demos retain idea/material stages without replacing user drafts', () => {
  assert.deepEqual(publicDemoData.map(d=>d.stage),['guided','documents']);
  assert.equal(demoProjects.filter(isFeaturedExample).length,2);
  for(const demo of publicDemoData){
    assert.equal(isWorkingProject(demo.project),false);
    assert.equal(demo.project.findings.length,0,'legacy invented findings must not appear');
    assert.ok(readSavedProject(demo.project),'current project schema must accept the evidence bundle');
    assert.equal(demo.project.modelReview?.records.length || 0,0,'manual answers must not masquerade as model analysis records');
    assert.match(renderReviewMarkdown(demo.project),/伦理与安全检查报告/);
  }
  assert.deepEqual(publicDemoData.map(d=>reportBasis(d.project)),['idea','materials']);
  const customer={...structuredClone(demoProjects[0]),id:'LOCAL-kept',name:'User-owned',reviewContract:undefined};
  let stored;
  writeDraftState({setItem:(_,v)=>{stored=JSON.parse(v);},removeItem:()=>{}},{projects:[customer,...publicDemoData.map(d=>d.project)],validation:{},lifecycle:{}});
  assert.deepEqual(stored.projects.map(p=>p.id),['LOCAL-kept']);
});

test('the idea demo uses only an initial idea and labelled answers as its review basis', () => {
  const demo=publicDemoData.find(d=>d.stage==='guided');
  assert.ok(demo.input.length<100);
  assert.equal(demo.project.useCase,demo.input);
  assert.deepEqual(demo.project.capabilities,[]);
  assert.equal(demo.project.evidenceReview.materials.length,0);
  assert.equal(demo.ideaConversation.length,4);
  assert.ok(demo.ideaPending.length);
  for(const note of demo.notes){
    assert.equal(note.citations.length,0,'README lines must not be used to judge an idea');
    assert.ok(note.ideaReferences.length);
    for(const ref of note.ideaReferences){
      const statement=ref.answerId?demo.ideaConversation.find(q=>q.id===ref.answerId).answer:demo.input;
      assert.ok(statement.includes(ref.quote));
    }
  }
});

test('every displayed citation matches a pinned original file and its line', async () => {
  for(const demo of publicDemoData){
    const originals=await Promise.all(demo.sources.map(async source=>{
      assert.match(source.url,/github\.com\/[^/]+\/[^/]+\/blob\/[a-f0-9]{40}\//);
      const text=await readFile(new URL(`../public${source.localUrl}`,import.meta.url),'utf8');
      assert.equal(createHash('sha256').update(text).digest('hex'),source.sha256);
      return text;
    }));
    for(const note of demo.notes)for(const citation of note.citations){
      assert.ok(citation.quote.trim());
      assert.equal(originals[citation.source].split('\n')[citation.line-1].trim(),citation.quote);
    }
  }
});

test('full and idea-only generators cannot reintroduce the retired runtime bundle', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'shijinshi-public-demo-'));
  try {
    for (const flags of [[], ['--idea-only']]) {
      const output = join(folder, 'generated.ts');
      execFileSync(process.execPath, ['scripts/build_public_demos.mjs', ...flags, `--output=${output}`], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'pipe' });
      const text = await readFile(output, 'utf8');
      const generated = JSON.parse(text.split(' = ')[1].trim().replace(/;$/, ''));
      assert.deepEqual(generated.map(d => d.project.id), ['SJS-DEMO-IDEA', 'SJS-DEMO-MATERIALS']);
      assert.ok(generated.every(d => !d.runData && !d.project.review?.runs.length));
      assert.doesNotMatch(text, /Bank Support|SJS-DEMO-RUNTIME|demos\/runtime/);
    }
    await assert.rejects(access(new URL('../public/demos/runtime', import.meta.url)));
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test('workspace defaults and saved archives cannot reintroduce retired demos', () => {
  assert.deepEqual(workspaceDemoProjects.map(p=>p.id), ['SJS-DEMO-IDEA','SJS-DEMO-MATERIALS']);
  assert.equal(defaultWorkspaceProjectId([]),'SJS-DEMO-IDEA');
  assert.equal(defaultWorkspaceProjectId(demoProjects),'SJS-DEMO-IDEA');
  const old = {...structuredClone(demoProjects[0]),review:{runs:[],issues:[],input:'已有旧练习，保留原始数据'}};
  const customer = {...structuredClone(demoProjects[0]),id:'LOCAL-active',origin:'user'};
  const retiredBank = {...structuredClone(customer),id:'SJS-DEMO-RUNTIME',name:'Bank Support',origin:'user'};
  assert.equal(isWorkingProject(retiredBank), false, 'the reserved retired demo id cannot become a customer preset by changing origin');
  const customerBank = {...structuredClone(customer),id:'LOCAL-bank-customer',name:'Bank Support'};
  assert.equal(isWorkingProject(customerBank), true, 'actual customer projects are not filtered by name');
  const saved = [old, ...demoProjects, retiredBank, customer];
  assert.deepEqual(saved.filter(isWorkspaceProject).map(p=>p.id), ['SJS-DEMO-IDEA','SJS-DEMO-MATERIALS','LOCAL-active']);
  assert.equal(defaultWorkspaceProjectId(saved),'LOCAL-active');
  let persisted;
  writeDraftState({setItem:(_,value)=>{persisted=JSON.parse(value)},removeItem:()=>{}},{projects:saved,validation:{},lifecycle:{}});
  assert.ok(persisted.projects.some(p=>p.id===old.id&&p.review.input===old.review.input),'hiding old practice must not erase stored input');
  assert.ok(persisted.projects.some(p=>p.id===customer.id));
  assert.ok(persisted.projects.some(p=>p.id===retiredBank.id), 'retiring the preset preserves any old saved source as an archive');
});
