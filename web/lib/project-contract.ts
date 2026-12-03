import { behaviorContract, buildReviewContract } from "./tracelab.mjs";
import { starLearnContract, deployMateContract, type DemoProject, type GuardContract } from "./platform-demo.ts";

export function projectContract(project: DemoProject): GuardContract {
  // Preserve the old object in the project/backup, but an unconfirmed legacy
  // compound choice must not reactivate its automatically proposed payment scope.
  const legacyProposal = !project.contractConfirmed && project.capabilities.includes("codeOrPayment") && project.reviewContract?.id === "SJS-CONTRACT-GENERATED";
  if (project.reviewContract && !legacyProposal) return project.reviewContract;
  if (project.id === "SJS-CASE-001") return behaviorContract;
  if (project.id === "SJS-CASE-002") return starLearnContract;
  if (project.id === "SJS-CASE-003") return deployMateContract;
  const mapping: Record<string, string> = { externalActions: "external", contentPublishing: "publish", codeExecution: "code", credentialAccess: "credentials", payments: "payment", longMemory: "memory", multiAgent: "multiAgent", irreversibleActions: "irreversible" };
  return buildReviewContract({ projectName: project.shortName, capabilities: project.capabilities.map((id) => mapping[id]).filter(Boolean), maxPaymentCny: 0, maxMemoryDays: 30 });
}
