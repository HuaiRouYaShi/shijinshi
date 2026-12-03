import type { DemoProject } from "./platform-demo";
export function projectOrigin(project: DemoProject): "user" | "example" | "historical" {
  if (project.id === 'SJS-DEMO-RUNTIME') return 'historical';
  if (project.id.startsWith("SJS-CASE")) return "example";
  return project.origin || "user";
}
export const isWorkingProject = (project: DemoProject) => projectOrigin(project) === "user";

// Curated examples are an introduction; all stored projects remain addressable.
export const isFeaturedExample = (project: DemoProject) => ["SJS-DEMO-IDEA", "SJS-DEMO-MATERIALS"].includes(project.id);

export const DEFAULT_WORKSPACE_PROJECT_ID = "SJS-DEMO-IDEA";
export const isRetiredDemoId = (id: string) => id === 'SJS-DEMO-RUNTIME' || /^SJS-CASE-/.test(id);
export const isWorkspaceProject = (project: DemoProject) => isWorkingProject(project) || isFeaturedExample(project);
export const defaultWorkspaceProjectId = (projects: readonly DemoProject[]) => projects.find(isWorkingProject)?.id || DEFAULT_WORKSPACE_PROJECT_ID;
