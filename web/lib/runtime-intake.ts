import { buildDraftProject, type IntakeFields } from '../app/screens/model.ts';
import { serviceRegionOptions, runtimeLocationQuestion } from './authorization-profile.ts';
import type { ServiceRegion } from './platform-demo';
import { intakeScopeError, type IntakeScopeSelection } from './intake-scope.ts';

export { runtimeLocationQuestion };
export type RuntimeLocation = { text: string; regions: ServiceRegion[] };

// Keep explicit legacy choices, but never turn words in a free-form answer
// (including negations and future plans) into confirmed legal applicability.
export function restoreRuntimeLocation(draft: { serviceLocation?: unknown; regions?: unknown }): RuntimeLocation {
  const regions = Array.isArray(draft.regions)
    ? [...new Set(draft.regions.filter((id): id is ServiceRegion => serviceRegionOptions.some(option => option.id === id)))]
    : [];
  return {
    text: typeof draft.serviceLocation === 'string' ? draft.serviceLocation.slice(0, 2000) : regions.map(id => serviceRegionOptions.find(option => option.id === id)!.label).join('、'),
    regions: regions.length ? regions : ['other'],
  };
}

export function runtimeScopeError(selection: IntakeScopeSelection) {
  return selection.capabilities.length || selection.textOnly ? intakeScopeError(selection) : '';
}

export function buildRuntimeProject(fields: IntakeFields, capabilities: string[], location: RuntimeLocation, textOnly = false) {
  const project = buildDraftProject({
    name: fields.name.trim(), owner: fields.owner.trim() || '待指定',
    summary: fields.summary.trim() || '尚未补充工作方式；接入后结合材料与运行记录核对。',
    users: fields.users.trim() || '使用者与受影响的人尚待确认。',
    additionalCapabilities: fields.additionalCapabilities,
  }, capabilities, 'runtime', location.regions);
  if (!capabilities.length && !textOnly) project.tools = ['工具与权限尚待确认'];
  project.modelReview = { records: [], answers: [
    ...(location.text.trim() ? [{ question: runtimeLocationQuestion, answer: location.text.trim() }] : []),
    ...(textOnly ? [{ question: '它会替人执行操作吗？', answer: '目前只生成内容，没有对外执行权限；仍可能处理个人信息或影响重要权益。' }] : []),
  ] };
  return project;
}
