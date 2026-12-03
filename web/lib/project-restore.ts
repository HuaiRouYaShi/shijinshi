import type { DemoProject } from "./platform-demo";
import { emptyReview } from "./review.ts";
import { projectOrigin } from "./project-scope.ts";

/** Restore identity on a new device; a collision creates an explicitly stale copy. */
export function restoreProjectBackup(restored: DemoProject, occupiedIds: readonly string[], copyId: string): DemoProject {
  if (restored.id.startsWith("LOCAL-") && !occupiedIds.includes(restored.id)) return structuredClone(restored);
  if (!copyId.startsWith("LOCAL-") || occupiedIds.includes(copyId)) throw new Error("恢复副本需要未占用的项目编号");
  return { ...structuredClone(restored), id: copyId, name: `${restored.name}（恢复副本）`, shortName: `${restored.shortName}（副本）`, origin: projectOrigin(restored),
    review: restored.review ? { ...structuredClone(restored.review), runs: restored.review.runs.map((run) => ({ ...structuredClone(run), projectId: copyId })) } : emptyReview() };
}
