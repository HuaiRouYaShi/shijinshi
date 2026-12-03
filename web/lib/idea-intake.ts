import { buildDraftProject, type IntakeFields } from '../app/screens/model.ts';
import type { ServiceRegion } from './platform-demo';

// Starter questions, not a simulated model conversation. Model follow-ups are
// generated separately from the customer's actual statement and answers.
export const ideaQuestions = [
  { id: 'people', question: '谁会使用它，哪些人可能受到影响？', reason: '先了解服务对象，判断是否涉及儿童、就业、医疗等需要特别考虑的情况。' },
  { id: 'data', question: '它会接触什么资料，准备怎样处理？', reason: '公开网页、私人文件和账号数据的处理边界不同；还没选服务或保存方式也可以直说。' },
  { id: 'actions', question: '它只给建议，还是会替人执行操作？', reason: '发送、付款或修改数据需要另行明确授权、确认和撤回方式。' },
  { id: 'uncertainty', question: '如果它答错了或拿不准，希望怎样处理？', reason: '帮助确定来源展示、人工核对、纠错和责任安排。' },
] as const;

export type IdeaAnswers = Partial<Record<typeof ideaQuestions[number]['id'], string>>;
export function ideaInputError(summary: string) {
  return !summary.trim() ? '先写一句你想让智能体做什么。其他内容可以稍后补充。' : summary.length > 12000 ? '请将初步想法控制在 12000 字以内。' : '';
}

export function buildIdeaProject(fields: IntakeFields, answers: IdeaAnswers = {}, capabilities: string[] = [], regions: ServiceRegion[] = ['other']) {
  const project = buildDraftProject({
    name: fields.name.trim() || '未命名的智能体想法',
    owner: fields.owner.trim() || '负责人待确定',
    summary: fields.summary.trim(),
    users: answers.people?.trim() || fields.users.trim() || '使用者与受影响的人待确认',
    additionalCapabilities: fields.additionalCapabilities,
  }, capabilities, 'guided', regions.length ? regions : ['other']);
  project.scope = '依据当前想法与补充回答提供设计建议；未回答的问题保留待确认，不要求提交文档或已有产品。';
  project.statusLabel = '想法初步预审';
  if (!capabilities.length) project.tools = ['具体工具能力尚待确认'];
  project.modelReview = { records: [], answers: ideaQuestions.flatMap(q => answers[q.id]?.trim() ? [{ question: q.question, answer: answers[q.id]!.trim() }] : []) };
  project.conditions = ['尚未确定的用途、人群、资料与动作边界可以继续补充', '设计建议在实现后再结合材料或运行记录验证'];
  project.residualRisk = ['当前依据限于想法和自述，尚不能判断实际运行行为'];
  return project;
}

export function restoreIdeaAnswers(value: unknown): IdeaAnswers {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(ideaQuestions.flatMap(q => typeof (value as Record<string, unknown>)[q.id] === 'string' ? [[q.id, (value as Record<string, string>)[q.id].slice(0, 4000)]] : []));
}
