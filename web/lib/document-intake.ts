import { buildDraftProject, restoreIntakeFields, type IntakeFields } from '../app/screens/model.ts';
import { readSavedProject } from './project-storage.ts';
import { projectContract } from './project-contract.ts';
import { reviewContext } from './review.ts';
import type { DemoProject } from './platform-demo';
import { currentModelReview } from './model-review.ts';

export const DOCUMENT_INTAKE_KEY = 'shijinshi.document-intake.v1';
export const blankDocumentFields = (): IntakeFields => ({ name: '', owner: '', summary: '', users: '' });
export function hasIntakeContent(fields: IntakeFields | null, capabilities: unknown = [], textOnly: unknown = false): boolean {
  return !!fields && (Object.values(fields).some(value => typeof value === 'string' && value.trim()) || (Array.isArray(capabilities) && capabilities.length > 0) || textOnly === true);
}

export function buildDocumentProject(fields: IntakeFields, previous?: DemoProject): DemoProject {
  if (!fields.name.trim()) throw new Error('请填写项目名称');
  const fresh = buildDraftProject({
    name: fields.name.trim(), owner: fields.owner.trim() || '待指定',
    summary: fields.summary.trim() || '未单独提供用途说明；本次核查范围以提交材料为准。',
    users: fields.users.trim() || '具体使用者与受影响的人群尚待核对。',
    additionalCapabilities: fields.additionalCapabilities,
  }, [], 'documents', ['other']);
  const project: DemoProject = { ...fresh, id: previous?.id || fresh.id, origin: 'user', tools: [], actions: [], capabilities: [], data: ['尚未确认'],
    scope: '依据提交材料核查；材料描述、示例能力与实际部署事实分别判断。',
    nextAction: '读取材料后补充不清楚的信息，生成核查报告',
    evidenceReview: previous?.evidenceReview, modelReview: previous?.modelReview, checkWorkflow: previous?.checkWorkflow,
  };
  // Only this unsubmitted intake draft is being edited. Keep its complete source files while
  // changing the draft scope; old analyses retain their original context and become stale.
  if (previous?.evidenceReview) {
    const before = reviewContext(previous, projectContract(previous));
    const after = reviewContext(project, projectContract(project));
    project.evidenceReview = { ...previous.evidenceReview, materials: previous.evidenceReview.materials.map(material => material.contextKey === before && !material.supersededBy ? { ...material, contextKey: after } : material) };
  }
  return project;
}

export function readDocumentDraft(value: unknown): { fields: IntakeFields; project?: DemoProject; answers: Record<string, string>; step: 'materials' | 'clarify'; pendingFiles: string[] } | null {
  if (!value || typeof value !== 'object') return null;
  const draft = value as Record<string, unknown>;
  const fields = restoreIntakeFields(draft.fields);
  if (!fields) return null;
  const savedProject = draft.project === undefined ? undefined : readSavedProject(draft.project);
  if (savedProject === null || (savedProject && savedProject.submissionMode !== 'documents')) return null;
  // Form edits are saved before another analysis is requested. Rebase this unfinished
  // intake on those edits so refreshing cannot offer an old report for the old scope.
  const project = savedProject && fields.name.trim() ? buildDocumentProject(fields, savedProject) : savedProject;
  const pendingFiles = Array.isArray(draft.pendingFiles) ? draft.pendingFiles.filter((name): name is string => typeof name === 'string' && !!name.trim() && name.length <= 1000).slice(0, 10) : [];
  const canClarify = !!fields.name.trim() && !pendingFiles.length && !!project && !!currentModelReview(project);
  const step = canClarify && draft.step !== 'materials' ? 'clarify' : 'materials';
  const answers = draft.answers && typeof draft.answers === 'object' && !Array.isArray(draft.answers)
    ? Object.fromEntries(Object.entries(draft.answers).filter(([question, answer]) => question.length <= 800 && typeof answer === 'string' && answer.length <= 4000)) as Record<string, string> : {};
  return { fields, project, answers, step, pendingFiles };
}

export function withDocumentAnswers(project: DemoProject, answers: Record<string, string>): DemoProject {
  const state = project.modelReview || { records: [], answers: [] };
  const merged = new Map(state.answers.map(answer => [answer.question, answer.answer]));
  for (const [question, answer] of Object.entries(answers)) {
    if (answer.trim()) merged.set(question, answer.trim());
    else merged.delete(question);
  }
  return { ...project, modelReview: { ...state, answers: [...merged].map(([question, answer]) => ({ question, answer })) } };
}
