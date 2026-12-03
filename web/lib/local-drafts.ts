import { demoProjects, type DemoProject } from "./platform-demo.ts";
import type { ValidationRecord } from "../app/screens/model";
import { isFeaturedExample } from "./project-scope.ts";

export const DRAFT_STORAGE_KEY = "shijinshi.drafts.v1";
export type DraftState = {
  projects: DemoProject[];
  validation: Record<string, ValidationRecord>;
  lifecycle: Record<string, string[]>;
};
type DraftStorage = Pick<Storage, "setItem" | "removeItem">;

export const isLocalDraft = (project: DemoProject) => !demoProjects.some((demo) => demo.id === project.id);

export function writeDraftState(storage: DraftStorage, state: DraftState) {
  const projects = state.projects.filter((item) => !isFeaturedExample(item) && (isLocalDraft(item) || item.review?.runs.length || item.review?.input || item.reviewContract));
  if (projects.length || Object.keys(state.validation).length || Object.keys(state.lifecycle).length) {
    storage.setItem(DRAFT_STORAGE_KEY, JSON.stringify({ ...state, projects }));
  } else {
    storage.removeItem(DRAFT_STORAGE_KEY);
  }
}

// 先保存成功，再返回新状态；失败时调用方保留原项目，不能只从界面移除。
export function deleteLocalProject(storage: DraftStorage, state: DraftState, id: string): DraftState {
  const target = state.projects.find((project) => project.id === id);
  if (!target || !isLocalDraft(target)) throw new Error("只能删除本机建立或恢复的项目。");
  const next = {
    projects: state.projects.filter((project) => project.id !== id),
    validation: Object.fromEntries(Object.entries(state.validation).filter(([key]) => key !== id)),
    lifecycle: Object.fromEntries(Object.entries(state.lifecycle).filter(([key]) => key !== id)),
  };
  writeDraftState(storage, next);
  return next;
}
