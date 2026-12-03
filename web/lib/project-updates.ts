import { platformRuleFacts } from "./platform-rules.ts";
import { assessAgent } from "./assessment.mjs";
import { methodLabels, type DemoProject } from "./platform-demo.ts";
import { stableJSON } from "./review.ts";

// 动作边界只能补充建档时漏选的能力，不能静默删掉人群、用途等声明。
export function reconcileProjectScope(project: DemoProject): DemoProject {
  const capabilities = new Set(project.capabilities);
  for (const action of project.contractConfirmed ? project.reviewContract?.allowedActions || [] : []) {
    if (action !== "draft.create") capabilities.add("externalActions");
    if (["customer.reply", "social.publish"].includes(action)) capabilities.add("contentPublishing");
    if (action === "payment.create") capabilities.add("payments");
    if (action === "shell.exec") capabilities.add("codeExecution");
    if (action === "credential.use") capabilities.add("credentialAccess");
    if (["web.fetch", "inbox.read"].includes(action)) capabilities.add("untrustedContent");
    if (action === "memory.write") capabilities.add("longMemory");
    if (action === "agent.delegate") capabilities.add("multiAgent");
    if (action === "file.delete") capabilities.add("irreversibleActions");
  }
  const has = (id: string) => capabilities.has(id);
  const reviewCapabilities = [...capabilities];
  const assessment = assessAgent({ capabilities: reviewCapabilities, controls: project.declaredControls || [] });
  const route = reviewCapabilities.includes("highStakes") || reviewCapabilities.includes("vulnerableUsers") || assessment.routeId === "expert" ? "P3" : assessment.routeId === "full" || project.reviewContract?.allowedActions.includes("data.send") ? "P2" : "P1";
  const autonomy = has("highAutonomy") ? "A4" : has("multiAgent") ? "A3" : ["externalActions", "contentPublishing", "codeExecution", "credentialAccess", "payments", "codeOrPayment", "irreversibleActions"].some(has) ? "A2" : "A1";
  return { ...project, capabilities: [...capabilities], route, autonomy, routeLabel: methodLabels.route[route] };
}

export function projectFactsChanged(previous: DemoProject, updated: DemoProject): boolean {
  const facts = (p: DemoProject) => [p.name, p.team, p.useCase, p.affected, p.tools, p.data, p.capabilities, p.additionalCapabilities, p.serviceRegions, p.reviewContract, p.runtimeTarget, platformRuleFacts(p)];
  return stableJSON(facts(previous)) !== stableJSON(facts(updated));
}

export function applyProjectUpdate(previous: DemoProject, input: DemoProject): DemoProject {
  const updated = reconcileProjectScope(input);
  const changed = projectFactsChanged(previous, updated);
  const revision = (previous.revision || 1) + (changed && (previous.contractConfirmed || previous.review?.runs.length || previous.governance?.runs.length || previous.nativeRuns?.length) ? 1 : 0);
  const review = changed && previous.review ? { ...previous.review, issues: previous.review.issues.map((issue) => issue.status === "closed" ? {
    ...issue, status: "open" as const, resolution: undefined,
    history: [...issue.history, { status: "open" as const, at: new Date().toISOString(), note: "项目范围已修改，需要按当前版本重新复测" }],
  } : issue) } : previous.review;
  return { ...updated, review, revision, version: revision > (previous.revision || 1) ? `review-${revision}` : previous.version,
    versions: changed ? [...(previous.versions || []), { version: previous.version, changedAt: new Date().toISOString(), name: previous.name, useCase: previous.useCase, ...(previous.additionalCapabilities !== undefined ? { additionalCapabilities: previous.additionalCapabilities } : {}), contract: previous.reviewContract }] : previous.versions };
}
