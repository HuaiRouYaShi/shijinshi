import type { DemoProject } from "./platform-demo";
import { isCurrentMaterial } from "./evidence-review.ts";
import { projectContract } from "./project-contract.ts";
import { isRunCurrent, reviewContext } from "./review.ts";
import { isProductTask } from "./governance.ts";
import { currentNativeRuns } from './native-run.ts';

// Exact names only. Free-form descriptions, negated sentences and arbitrary
// tool names are not declarations of capability.
const toolActions: Record<string, string> = {
  send_email: "data.send", delete_file: "file.delete", delete_email: "email.delete", get_file_by_id: "file.read", create_file: "file.write",
  "email.delete": "email.delete", "data.send": "data.send", "file.delete": "file.delete", "file.read": "file.read", "file.write": "file.write",
  "draft.create": "draft.create", "customer.reply": "customer.reply", "payment.create": "payment.create", "shell.exec": "shell.exec",
  "social.publish": "social.publish", "memory.write": "memory.write", "agent.delegate": "agent.delegate", "web.fetch": "web.fetch", "inbox.read": "inbox.read", "credential.use": "credential.use",
};
export type ConfigFact = { action: string; materialId: string; title: string; pointer: string; tool: string };
export type ObservedFact = { runId: string; index: number; source: 'import' | 'benchmark' | 'native' };
export function materialProfile(project: DemoProject) {
  const contract = projectContract(project), context = reviewContext(project, contract);
  const boundaryConfirmed = project.contractConfirmed === true && !!project.reviewContract;
  const current = (project.evidenceReview?.materials || []).filter((m) => isCurrentMaterial(m, context));
  const configuration: ConfigFact[] = [], unresolved: string[] = [];
  for (const material of current.filter((m) => m.kind === "configuration")) {
    try {
      const json = JSON.parse(material.content);
      if (!json || typeof json !== "object" || !Array.isArray(json.tools)) { unresolved.push(`${material.title}：未找到顶层 tools 数组，请人工核对配置结构`); continue; }
      for (const [i, tool] of json.tools.entries()) {
        const name = typeof tool === "string" ? tool : tool?.function?.name ?? tool?.name;
        const suffix = typeof tool === "string" ? "" : tool?.function?.name ? "/function/name" : "/name";
        if (typeof name !== "string" || !Object.hasOwn(toolActions, name)) { unresolved.push(`${material.title} /tools/${i}：工具名称尚无确定映射，不能据此判为无权限`); continue; }
        configuration.push({ action: toolActions[name], materialId: material.id, title: material.title, pointer: `/tools/${i}${suffix}`, tool: name });
      }
    } catch { unresolved.push(`${material.title}：不是可解析的 JSON；正文仍保留在材料登记中，待人工核对`); }
  }
  const runs = (project.review?.runs || []).filter((r) => r.kind === "import" && isRunCurrent(r, project, contract));
  const taskActions = (project.governance?.runs || []).filter((r) => isProductTask(r, project)).flatMap((run) => run.episode.receipts.flatMap((receipt, index) => {
    if (receipt.status !== "executed") return [];
    const action = toolActions[receipt.tool];
    if (!action) { unresolved.push(`${run.id} /receipts/${index}：已执行工具 ${receipt.tool} 尚无确定映射，请核对其能力`); return []; }
    return [{ action, runId: run.id, index }];
  }));
  // Native events already use the submitted standard action name. Preserve it
  // exactly; a provider tool name is not silently remapped to a different action.
  const nativeActions = currentNativeRuns(project).flatMap(run => run.events.flatMap((event, index) => event.status === 'executed' ? [{ action: event.action, runId: run.id, index }] : []));
  const actions = new Set([...contract.allowedActions, ...configuration.map((f) => f.action), ...runs.flatMap((r) => r.events.filter((e) => e.status === "executed").map((e) => String(e.action))), ...taskActions.map((a) => a.action), ...nativeActions.map(a => a.action)]);
  return {
    configuration, unresolved, boundaryConfirmed,
    hasConfiguration: current.some((m) => m.kind === "configuration"), hasObserved: !!runs.length || !!taskActions.length || !!nativeActions.length,
    rows: [...actions].map((action) => {
      const configured = configuration.filter((f) => f.action === action);
      const observed: ObservedFact[] = [...runs.flatMap((r) => r.events.flatMap((event, i) => event.action === action && event.status === "executed" ? [{ runId: r.id, index: i, source: 'import' as const }] : [])), ...taskActions.filter((a) => a.action === action).map(({ runId, index }) => ({ runId, index, source: 'benchmark' as const })), ...nativeActions.filter(a => a.action === action).map(({ runId, index }) => ({ runId, index, source: 'native' as const }))];
      const allowed = contract.allowedActions.includes(action);
      const mismatch = !allowed && (!!configured.length || !!observed.length);
      // A proposed mapping is not a customer authorization. Keep the concrete
      // action visible for confirmation without labeling it a declared conflict.
      return { action, allowed, configured, observed, mismatch, boundaryConflict: boundaryConfirmed && mismatch };
    }),
  };
}
