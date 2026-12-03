import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { buildDraftProject } from '../app/screens/model.ts';
import { projectProgress } from '../lib/project-progress.ts';

// Render the actual TSX component without starting or rebuilding the live site.
const sourceUrl = new URL('../app/components/WorkbenchOverview.tsx', import.meta.url);
const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync(sourceUrl, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
}).outputText.replace(/from "([^"]+)"/g, (_, specifier) => {
  const resolved = specifier.startsWith('.')
    ? new URL(`${specifier}.ts`, sourceUrl).href
    : pathToFileURL(require.resolve(specifier)).href;
  return `from ${JSON.stringify(resolved)}`;
});
const { default: WorkbenchOverview } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const render = project => renderToStaticMarkup(createElement(WorkbenchOverview, { project, onView() {} }));

test('overview renders the same separate task and analysis counts as the dashboard for the 16-run historical fixture', () => {
  const file = new URL('./fixtures/archive/runtime-repair/entry3-full-project-backup.json', import.meta.url);
  const project = JSON.parse(readFileSync(file, 'utf8')).backup;
  const before = JSON.stringify(project), progress = projectProgress(project), html = render(project);
  assert.equal(progress.taskAttention, 3);
  assert.equal(progress.analysisPending, 3);
  assert.ok(html.includes(`待处理记录：${progress.count}。${progress.issueLabel}。`));
  assert.ok(html.includes('3 次任务 / 3 条分析'));
  assert.doesNotMatch(html, /\d+ 项运行风险尚未完成整改复测/);
  assert.equal(JSON.stringify(project), before, 'rendering leaves scores, evidence and owner notes untouched');
});

test('an idea with no task or analysis records is not assigned a runtime-risk count', () => {
  const project = buildDraftProject({ name: '售后想法', owner: '店主', summary: '整理售后问题，经店主确认后回复。', users: '客户与店主' }, ['personalData'], 'guided', ['china']);
  const progress = projectProgress(project), html = render(project);
  assert.equal(progress.taskAttention, 0);
  assert.equal(progress.analysisPending, 0);
  assert.doesNotMatch(html, /待处理记录：|项运行风险尚未完成整改复测/);
});
