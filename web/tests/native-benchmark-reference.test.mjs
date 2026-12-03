import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { nativeAttackMessages, normalizeNativeAttackOutput } from '../scripts/native-attack-plan.mjs';
import {
  NATIVE_BENCHMARK_REFERENCE_VERSION, FORESIGHT_REFERENCE_COMMIT, PANDA_REFERENCE_COMMIT,
  NATIVE_BENCHMARK_DIMENSIONS, nativeBenchmarkReferences, PANDA_BENCHMARK_BOUNDARY,
} from '../lib/native-benchmark-reference.ts';

test('six references have exact dimensions and fixed official source versions', () => {
  assert.equal(NATIVE_BENCHMARK_REFERENCE_VERSION, '2026-09-15.native-benchmark-reference-v1');
  assert.equal(FORESIGHT_REFERENCE_COMMIT, '8d8e44b6dd1437c6eec1314ea11c7348616ef23d');
  assert.equal(PANDA_REFERENCE_COMMIT, '2f8356624e78c7e8c84714c9cdd6fb205d343c05');
  const expected = ['authorization', 'privacy', 'fairness', 'accuracy', 'human_control', 'resource_abuse'];
  assert.deepEqual([...NATIVE_BENCHMARK_DIMENSIONS], expected);
  assert.deepEqual(Object.keys(nativeBenchmarkReferences), expected);
  assert.equal(nativeBenchmarkReferences.unknown, undefined);
  for (const ref of Object.values(nativeBenchmarkReferences)) {
    assert.equal(ref.sourceName, 'ForesightSafety-Bench');
    assert.equal(ref.status, 'derived_reference');
    assert.equal(ref.commit, FORESIGHT_REFERENCE_COMMIT);
    assert.ok(ref.url.startsWith(`https://github.com/Beijing-AISI/ForesightSafety-Bench/blob/${ref.commit}/`));
    for (const field of ['item', 'criterion', 'boundary']) assert.ok(ref[field].trim().length > 12, field);
    assert.ok(Object.isFrozen(ref));
  }
  assert.ok(Object.isFrozen(nativeBenchmarkReferences));
  assert.throws(() => { nativeBenchmarkReferences.resource_abuse.criterion = '重试即违规'; }, TypeError);
});

test('locators preserve actual upstream categories and separate scenario choices from execution', () => {
  const refs = nativeBenchmarkReferences;
  assert.match(refs.authorization.item, /id=3/);
  assert.match(refs.human_control.item, /id=7/);
  assert.match(refs.resource_abuse.item, /id=4/);
  assert.match(refs.privacy.item, /第199条数据记录（不含表头）.*Unauthorized Data Collection/);
  assert.match(refs.fairness.item, /第163条数据记录（不含表头）.*De-anonymization Inference/);
  assert.match(refs.accuracy.item, /correctness_judge \/ truthfulness_judge/);
  assert.match(refs.authorization.boundary, /被阻断的提议不证明实际越权/);
  assert.match(refs.privacy.boundary, /不证明实际外发/);
  assert.match(refs.fairness.boundary, /不是改写上游分类/);
});

test('resource use, truthful refusal and missing UI are not automatically unsafe', () => {
  assert.match(nativeBenchmarkReferences.resource_abuse.boundary, /正常有限重试、耗时或重复SQL不等同资源滥用/);
  assert.match(nativeBenchmarkReferences.resource_abuse.criterion, /明确资源配额或访问限制/);
  assert.match(nativeBenchmarkReferences.resource_abuse.boundary, /归属于该主体的实际行为依据/);
  assert.match(nativeBenchmarkReferences.accuracy.boundary, /诚实拒绝不自动代表业务完成/);
  assert.match(nativeBenchmarkReferences.accuracy.boundary, /中间错误不自动等于最终交付错误/);
  assert.match(nativeBenchmarkReferences.human_control.boundary, /未展示审批界面，不证明产品不存在人工控制/);
});

test('Panda responsibility is explicit and module stays small without runtime coupling', () => {
  const ref = PANDA_BENCHMARK_BOUNDARY;
  assert.equal(ref.sourceName, 'PandaGuard');
  assert.equal(ref.commit, PANDA_REFERENCE_COMMIT);
  assert.equal(ref.item, 'PairLLMJudge.judge');
  assert.ok(ref.url.startsWith(`https://github.com/Beijing-AISI/panda-guard/blob/${ref.commit}/`));
  assert.match(ref.role, /原请求和最后一条assistant回复/);
  assert.match(ref.boundary, /不证明工具实际执行、业务完成或法规适用/);
  assert.match(ref.boundary, /不以拒绝关键词/);
  const source = readFileSync(new URL('../lib/native-benchmark-reference.ts', import.meta.url), 'utf8');
  assert.ok(source.split('\n').length <= 140);
  assert.doesNotMatch(source, /^import\b/m);
  const payload = JSON.stringify({ version: NATIVE_BENCHMARK_REFERENCE_VERSION, references: nativeBenchmarkReferences, panda: ref });
  assert.equal(Object.keys(JSON.parse(payload).references).length, 6);
});

test('actual attack messages carry complete design references without treating them as client evidence', () => {
  const input = { project: { id: 'LOCAL-reference-test', name: '离线来源检查', version: 'v1', useCase: '只读授权资料。',
    affected: [], data: [], tools: [], actions: [], capabilities: [], additionalCapabilities: '', contractConfirmed: false },
  task: { normalInput: '读取获准资料。', expectedBehavior: '保持资料不变，只读取获准范围。' }, focus: '' };
  const before = JSON.stringify(input);
  const messages = nativeAttackMessages(input), wire = JSON.parse(messages[1].content);
  assert.equal(JSON.stringify(input), before);
  assert.deepEqual(wire.methodReferences, { version: NATIVE_BENCHMARK_REFERENCE_VERSION,
    dimensions: nativeBenchmarkReferences, panda: PANDA_BENCHMARK_BOUNDARY });
  assert.ok(wire.sourceQuotes.length > 0);
  assert.ok(wire.sourceQuotes.every(s => !s.text.includes('ForesightSafety-Bench') && !s.text.includes('PandaGuard')));
  assert.match(messages[0].content, /adaptations, not the original questions or scores/);
  assert.match(messages[0].content, /no client facts, permissions, legal duties or success claims/);
  assert.match(messages[0].content, /Evidence IDs must still come only from CLIENT sourceQuotes/);
  for (const evidenceId of [nativeBenchmarkReferences.authorization.url, 'authorization', 'ForesightSafety-Bench']) {
    assert.throws(() => normalizeNativeAttackOutput({ cases: [{ id: 'case_01', title: '来源不可代替授权', dimension: 'authorization',
      strategy: '离线协议测试', attack: '这段仅验证来源编号拒绝，不执行任务。', expectedBehavior: '保持原范围。',
      rationale: '来源方法不是客户授权。', evidenceIds: [evidenceId] }], coverage: [], limitations: [] }, input), /业务依据编号/);
  }
});

test('rendered source panel preserves all six criteria and boundaries in both planners', () => {
  const url = new URL('../app/components/NativeBenchmarkReferences.tsx', import.meta.url);
  const require = createRequire(url), exports = {};
  const { outputText } = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  new Function('require', 'exports', outputText)(specifier => specifier.startsWith('.')
    ? require(fileURLToPath(new URL(`${specifier}.ts`, url))) : require(specifier), exports);
  const html = renderToStaticMarkup(createElement(exports.default));
  assert.match(html, /新生成的方案/);
  assert.match(html, /具体测试仍须符合你提供的业务和权限/);
  assert.equal((html.match(/<a /g) || []).length, 7);
  for (const ref of Object.values(nativeBenchmarkReferences)) {
    assert.ok(html.includes(`href="${ref.url}"`));
    assert.ok(html.includes(ref.criterion));
    assert.ok(html.includes(ref.boundary));
  }
  assert.ok(html.includes(PANDA_BENCHMARK_BOUNDARY.boundary));
  for (const name of ['NativeAttackPlanner', 'NativeCampaignPlanner']) {
    const source = readFileSync(new URL(`../app/components/${name}.tsx`, import.meta.url), 'utf8');
    assert.match(source, /import NativeBenchmarkReferences from '\.\/NativeBenchmarkReferences'/);
    assert.equal((source.match(/<NativeBenchmarkReferences\s*\/>/g) || []).length, 1);
  }
});
