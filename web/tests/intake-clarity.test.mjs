import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildDraftProject, capabilityChoices } from '../app/screens/model.ts';
import { discoverScope } from '../lib/scope-discovery.ts';
import { projectContract } from '../lib/project-contract.ts';

const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');

test('idea scope reminders quote the customer and remain unconfirmed until selected', () => {
  const summary = '售后助手读取客户资料。客户的历史记录会跨会话保存。店主确认后再发送回复。第一版不执行退款，不执行转账。';
  const project = buildDraftProject({ name: '想法入口试用', owner: '虚构店主', summary, users: '店主与客户' }, ['externalActions'], 'guided', ['china']);
  const before = discoverScope(project);
  const memory = before.omissions.find(signal => signal.capability === 'longMemory');
  assert.equal(memory.evidence.quote, '客户的历史记录会跨会话保存');
  assert.equal(memory.evidence.title, '产品用途');
  assert.equal(memory.declared, false);
  assert.ok(memory.reason.includes('保存'));
  assert.ok(memory.question.includes('多久'));
  assert.ok(!project.capabilities.includes('longMemory'));
  assert.ok(!projectContract(project).allowedActions.includes('data.send'));
  assert.ok(!before.capabilities.includes('codeOrPayment'));
  const confirmed = discoverScope({ ...project, capabilities: [...project.capabilities, 'longMemory'] });
  assert.ok(!confirmed.omissions.some(signal => signal.capability === 'longMemory'));
  assert.equal(confirmed.signals.find(signal => signal.capability === 'longMemory').declared, true);
  // Selecting a reminder changes its confirmation state; the available checklist remains preset.
  assert.ok(capabilityChoices.some(choice => choice.id === 'longMemory'));
  assert.equal(new Set(capabilityChoices.map(choice => choice.id)).size, capabilityChoices.length);
});

test('scope screen distinguishes the preset checklist, quoted clues, and unselected functions', () => {
  const intake = source('../app/screens/IntakeScreen.tsx');
  const signals = source('../app/components/ScopeSignals.tsx');
  assert.match(intake, /平台依据库预设的功能清单/);
  assert.match(intake, /平台匹配其中的相关词句，再与已勾选功能比较/);
  assert.match(intake, /未勾选表示尚未声明/);
  assert.match(intake, /onEdit=\{\(\) => setIntakeStep\(0\)\}/);
  assert.match(signals, /quote=\{s\.evidence\.quote\}/);
  assert.match(signals, /为什么询问：/);
  assert.match(signals, /不算已声明功能/);
  assert.match(signals, /返回修改产品描述/);
});

test('customer intake, materials, analysis and homepage keep data-use notice without service branding', () => {
  for (const file of ['../app/screens/IntakeScreen.tsx', '../app/screens/HomeScreen.tsx', '../app/components/MaterialSubmission.tsx', '../app/components/ModelReviewPanel.tsx']) {
    const text = source(file);
    assert.doesNotMatch(text, /(?:status|modelStatus|record)\.(?:provider|model)\b/i, file);
    assert.doesNotMatch(text, /DeepSeek|deepseek|发送给|显示服务商|模型结果/, file);
    if (file.endsWith('/HomeScreen.tsx')) {
      assert.match(text, /回答、所选材料文字及相关运行记录会发送至平台配置的模型服务进行分析/, file);
      assert.match(text, /测试证据随项目保存在本机浏览器；运行恢复记录、攻击方案和多模型批次另保存在本机服务中/, file);
    } else if (file.endsWith('/ModelReviewPanel.tsx')) {
      assert.match(text, /项目说明、实际输入、回复与工具记录将发送至平台配置的模型服务进行分析/, file);
      assert.match(text, /本次回答和已提交材料将发送至平台配置的模型服务进行分析/, file);
      assert.match(text, /分析可能产生模型调用费用；已发出的请求即使取消，也可能计费/, file);
      assert.match(text, /请仅提交获授权的脱敏内容/, file);
    } else {
      assert.match(text, /本次回答及材料用于生成检查报告，由平台分析服务处理/, file);
    }
  }
  assert.match(source('../app/components/ModelReviewPanel.tsx'), /分析时间：/);
});
