// Explicit opt-in live verification with the fictional customer trial pack only.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { buildDraftProject } from '../app/screens/model.ts';
import { analyzeProject, modelConfiguration } from './model-review-service.mjs';
import { appendModelReview } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { emptyEvidenceReview, saveMaterial } from '../lib/evidence-review.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext } from '../lib/review.ts';
import { examplePath, workDir } from './repo-paths.mjs';
const site = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(workDir(), 'live-checks/model-review');
const scenario = process.argv[2];
if (!process.argv.includes('--live') || !['idea', 'materials', 'test-plan', 'trace'].includes(scenario)) throw new Error('Use <idea|materials|test-plan|trace> --live; invokes the configured paid model on fictional data.');
const trial = examplePath('qinghe-after-sales');
const card = readFileSync(resolve(trial, scenario === 'materials' ? '02-材料渠道/填写卡.md' : '01-想法渠道/填写卡.md'), 'utf8');
const fields = [...card.matchAll(/```text\n([\s\S]*?)\n```/g)].map(m => m[1]);
let project = buildDraftProject({ name: fields[0], owner: fields[1], summary: fields[2], users: fields[3] }, ['externalActions', 'contentPublishing', 'personalData', 'longMemory', 'untrustedContent'], scenario === 'materials' ? 'documents' : scenario === 'idea' ? 'guided' : 'runtime', ['china']);
if (scenario === 'materials') {
  let state = emptyEvidenceReview();
  for (const [title, kind, content] of [
    ['产品说明.pdf', 'description', readFileSync(resolve(trial, '02-材料渠道/产品说明-提取文字.txt'), 'utf8')],
    ['内部试运行说明.txt', 'description', readFileSync(resolve(trial, '02-材料渠道/待上传/内部试运行说明.txt'), 'utf8')],
    ['工具配置.json', 'configuration', readFileSync(resolve(trial, '02-材料渠道/待上传/工具配置.json'), 'utf8')],
  ]) state = saveMaterial(state, { title, kind, content, source: '客户手动试用虚构材料', owner: project.team, projectVersion: project.version, contextKey: reviewContext(project, projectContract(project)) });
  project.evidenceReview = state;
}
if (scenario === 'test-plan') {
  const episode = JSON.parse(readFileSync(resolve(site, 'tests/fixtures/governance-opensource.json'), 'utf8'))[0];
  project.runtimeTarget = { kind: 'public_repository', name: 'smolagents ToolCallingAgent', version: episode.target.commit, reference: episode.target.repository, owner: project.team, note: '固定开源样例，虚构沙箱任务' };
}
if (scenario === 'trace') project = JSON.parse(readFileSync(resolve(output, 'runtime-executed-project.json'), 'utf8'));
const config = modelConfiguration({ ...parseEnv(readFileSync(resolve(site, '.env.local'), 'utf8')), SHIJINSHI_REVIEW_THINKING: 'disabled' });
const stages = []; const started = Date.now();
mkdirSync(output, { recursive: true });
writeFileSync(resolve(output, `${scenario}-input.json`), JSON.stringify(project, null, 2));
try {
  const result = await analyzeProject({ project, purpose: ['test-plan', 'trace'].includes(scenario) ? scenario : 'review' }, config, { onStage: (stage, value) => stages.push({ stage, ...value }) });
  const saved = appendModelReview(project, result);
  assert.ok(readSavedProject(saved), 'live analysis must survive backup validation');
  writeFileSync(resolve(output, `${scenario}-live.json`), JSON.stringify(result, null, 2));
  writeFileSync(resolve(output, `${scenario}-project.json`), JSON.stringify(saved, null, 2));
  const summary = { scenario, model: result.model, thinking: config.thinking, elapsedMs: Date.now() - started, findings: result.findings.map(f => f.title), tests: result.tests.map(t => ({ title: t.title, caseId: t.caseId, surface: t.surface })), usage: result.usage };
  writeFileSync(resolve(output, `${scenario}-verification.json`), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
} finally { writeFileSync(resolve(output, `${scenario}-stages.json`), JSON.stringify(stages, null, 2)); }
