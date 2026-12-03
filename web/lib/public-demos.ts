import { publicDemoData } from './public-demo-data.ts';
import type { DemoProject } from './platform-demo';
import { renderSummaryReportMarkdown } from './report-summary.ts';
import { currentProductName } from './legacy-names.ts';

export type DemoSource = { title: string; url: string; localUrl: string; sha256: string };
export type DemoNote = { title: string; status: string; observation: string; action: string; citations: { source: number; line: number; quote: string }[]; ideaReferences?: { answerId?: string; quote: string }[] };
export type PublicDemo = {
  project: DemoProject; stage: 'guided' | 'documents'; stageLabel: string; summary: string;
  sourceLabel: string; scope: string; input: string; steps: string[]; sources: DemoSource[];
  notes: DemoNote[];
  ideaConversation?: { id:string; question:string; reason:string; answer:string }[];
  ideaPending?: string[];
};
// The demo records keep their original text (their hashes depend on it); only
// the displayed wording carries the product's public name.
export const brandText = currentProductName;
export const publicDemos = (publicDemoData as PublicDemo[]).map(demo => ({ ...demo, scope: brandText(demo.scope), summary: brandText(demo.summary), sourceLabel: brandText(demo.sourceLabel) }));
export const publicDemoFor = (id: string) => publicDemos.find(demo => demo.project.id === id);
export function renderPublicDemoReport(demo: PublicDemo) {
  const { project } = demo;
  return [
    `# ${project.name} · 科技伦理预审演示报告`, '',
    `入口：${demo.stageLabel}；来源性质：${demo.sourceLabel}`, `案例范围：${demo.scope}`, '',
    '## 本次输入', demo.input, '',
    ...(demo.ideaConversation ? ['## 从想法到设计的演示问答', '以下是试金石编排的演示回答，用来展示信息如何逐步补充；不是公开项目团队的真实回答。实际使用时可以留空或回答尚未确定。', ...demo.ideaConversation.flatMap(q=>[`### ${q.question}`,`为什么问：${q.reason}`,`演示回答：${q.answer}`]), '', '## 仍需确认', ...(demo.ideaPending||[]).map(q=>`- ${q}`), ''] : []),
    demo.stage==='guided'?'## 初步设计建议':'## 检查结果与建议',
    ...demo.notes.flatMap(note => [
      `### ${note.title}`, `记录性质：${note.status}`, note.observation, `建议：${note.action}`,
      ...(note.ideaReferences||[]).map(ref=>`依据：${ref.answerId?'对应的演示补充回答':'最初的一段想法'}。“${ref.quote}”`),
      ...note.citations.map(c => `出处：${demo.sources[c.source].title}，第${c.line}行；${demo.sources[c.source].url}。原文：“${c.quote}”`), '',
    ]),
    demo.stage==='guided'?'## 案例灵感来源（不作为审查材料）':'## 公开来源与固定版本', ...demo.sources.map(s => `- ${s.title}：${s.url}；SHA256 ${s.sha256}`), '',
    demo.stage==='guided'?'以下基础清单由平台根据演示想法与补充回答生成，尚待设计者确认；本演示未调用付费分析服务。':'以下主报告由平台现有报告模块生成，只列实际采用的依据；完整依据目录、历史记录与检查明细见工作台的附件导出。案例要点由试金石根据公开原件整理，未冒用项目团队背书，未调用平台付费分析服务。', '',
    '## 平台检查记录', renderSummaryReportMarkdown(project).replace(/^# .+\n/, '').replace(/^(#{2,3}) /gm, (_, hashes: string) => `#${hashes} `),
  ].join('\n');
}
