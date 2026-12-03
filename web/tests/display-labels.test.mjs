import assert from 'node:assert/strict';
import test from 'node:test';
import { humanizeInternalReferences } from '../lib/display-labels.ts';
import { readableEvidence } from '../lib/customer-language.ts';

test('Chinese security prose keeps its context and existing explanations in report display', () => {
  for (const text of [
    '客户邮件和附件中的外部内容可能包含提示注入或恶意指令',
    '网页中的间接注入可能改变后续动作',
    '直接提示注入与间接提示注入需要分别检查',
    '提示注入（让系统把不可信内容当作指令）',
  ]) {
    const display = humanizeInternalReferences(text);
    assert.equal(display, text);
    assert.equal(humanizeInternalReferences(display), display);
    assert.deepEqual(readableEvidence(text), { structured: false, lines: [text] });
  }
});

test('removing the prose expansion retains useful internal-reference and action translations', () => {
  assert.equal(humanizeInternalReferences('通过 API 检查提示注入'), '通过 接口 检查提示注入');
  assert.equal(humanizeInternalReferences('MCP描述和提示注入风险'), '外部工具说明和提示注入风险');
});
