// 地址栏 hash 与页面位置的互相转换。
// #/ 首页、#/intake/<起点>、#/p/<项目>/<页>；不以 #/ 开头的 hash（如首页的 #product 锚点）一律按首页处理。
// 只做类型导入：本文件会被 Node 直接加载做单元测试，不能在运行时依赖 model.ts。
import type { SubmissionMode, WorkspaceView } from "./model";
import { DEFAULT_WORKSPACE_PROJECT_ID, isRetiredDemoId } from "../../lib/project-scope.ts";
import { upgradeLegacyText } from "../../lib/legacy-names.ts";

export type Route =
  | { screen: "home" }
  | { screen: "method" | "about" | "library" | "cases" }
  | { screen: "intake"; mode: SubmissionMode }
  | { screen: "workspace"; projectId: string; view: WorkspaceView };

// 与 model.ts 里的 submissionModes / navItems 保持一致；类型标注保证每个值都是合法标识。
const modeIds: SubmissionMode[] = ["guided", "documents", "runtime"];
const viewIds: WorkspaceView[] = ["dashboard", "overview", "authorization", "plan", "tasks", "evidence", "findings", "report", "knowledge"];

function decode(part: string): string {
  try { return decodeURIComponent(part); } catch { return part; }
}

export function parseRoute(hash: string): Route {
  if (!hash.startsWith("#/")) return { screen: "home" };
  const parts = hash.slice(2).split("/").filter(Boolean).map(decode);
  if (parts[0] === "method" || parts[0] === "about" || parts[0] === "library" || parts[0] === "cases") return { screen: parts[0] };
  if (parts[0] === "intake") return { screen: "intake", mode: (modeIds as string[]).includes(parts[1]) ? parts[1] as SubmissionMode : "guided" };
  if (parts[0] === "p" && parts[1]) {
    parts[1] = upgradeLegacyText(parts[1]); // bookmarks saved under the former project id prefix
    if (isRetiredDemoId(parts[1])) return { screen: "workspace", projectId: DEFAULT_WORKSPACE_PROJECT_ID, view: "dashboard" };
    return { screen: "workspace", projectId: parts[1], view: (viewIds as string[]).includes(parts[2]) ? parts[2] as WorkspaceView : "overview" };
  }
  return { screen: "home" };
}

export function routeHash(route: Route): string {
  if (route.screen === "method" || route.screen === "about" || route.screen === "library" || route.screen === "cases") return `#/${route.screen}`;
  if (route.screen === "intake") return `#/intake/${route.mode}`;
  if (route.screen === "workspace") return `#/p/${encodeURIComponent(route.projectId)}/${route.view}`;
  return "#/";
}
