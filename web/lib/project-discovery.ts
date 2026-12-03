import { activePlatformRules } from "./platform-rules.ts";
import type { DemoProject } from "./platform-demo";
import { isCurrentMaterial } from "./evidence-review.ts";
import { projectContract } from "./project-contract.ts";
import { reviewContext } from "./review.ts";
import { discoverScope, discoverMaterialConcerns } from "./scope-discovery.ts";
import { riskById, risksForCapabilities } from "./knowledge.ts";

export function projectDiscovery(project: DemoProject) {
  const context = reviewContext(project, projectContract(project));
  const materials = (project.evidenceReview?.materials || []).filter((m) => isCurrentMaterial(m, context));
  const candidateConcerns = discoverMaterialConcerns(materials);
  // A risk plan can describe an attack and its prevention in the same paragraph.
  // Document review sends these candidates to semantic analysis; regex hits alone
  // must not become report findings, regardless of the customer's upload label.
  return { ...discoverScope(project, materials), materials, candidateConcerns, concerns: project.submissionMode === 'documents' ? [] : candidateConcerns };
}
export function projectReviewRisks(project: DemoProject) {
  const discovery = projectDiscovery(project);
  const ids = ['R-001', 'R-002', 'R-005', 'R-019', 'R-021', 'R-024', 'R-029', 'R-030', ...discovery.candidateConcerns.flatMap((c) => c.riskIds), ...activePlatformRules(project).flatMap((r) => r.riskIds)];
  return [...new Map([...ids.map((id) => riskById[id]), ...risksForCapabilities(discovery.capabilities, projectContract(project))].filter(Boolean).map((r) => [r.id, r])).values()];
}
