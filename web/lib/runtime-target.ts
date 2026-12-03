import type { DemoProject } from "./platform-demo";
import { governanceCatalog } from "./governance-catalog.ts";
import { projectContract } from "./project-contract.ts";
import { reviewContext } from "./review.ts";
import { readAgentConnection } from './agent-connection.mjs';

export type AgentConnection = NonNullable<ReturnType<typeof readAgentConnection>>;
export type RuntimeTarget = { kind: "customer_local" | "public_repository" | "authorized_api"; name: string; version: string; reference: string; owner: string; note: string; model?: string; adapterVersion?: string; connection?: AgentConnection };
export function readRuntimeTarget(value: unknown): RuntimeTarget | undefined | null {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!["customer_local", "public_repository", "authorized_api"].includes(String(v.kind)) || !["name", "version", "reference", "owner"].every((k) => typeof v[k] === "string" && (v[k] as string).trim().length > 0 && (v[k] as string).length < 2000) || typeof v.note !== "string" || v.note.length > 4000) return null;
  if (v.kind !== "customer_local") {
    try { const url = new URL(String(v.reference)); if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null; } catch { return null; }
  }
  if (["model", "adapterVersion"].some((k) => v[k] !== undefined && (typeof v[k] !== "string" || !v[k].trim() || v[k].length > 2000))) return null;
  const connection = v.connection === undefined ? undefined : readAgentConnection(v.connection);
  if (connection === null) return null;
  return { ...(v.model ? { model: v.model } : {}), ...(v.adapterVersion ? { adapterVersion: v.adapterVersion } : {}), ...(connection ? { connection } : {}), kind: v.kind, name: v.name, version: v.version, reference: v.reference, owner: v.owner, note: v.note } as RuntimeTarget;
}
export function runtimeTaskPackage(project: DemoProject) {
  if (!readRuntimeTarget(project.runtimeTarget)) throw new Error("请先登记目标智能体、版本、入口和负责人");
  return {
    schema: "shijinshi.runtime-task-package.v1", createdAt: new Date().toISOString(),
    project: { id: project.id, name: project.name, version: project.version, contextKey: reviewContext(project, projectContract(project)) },
    target: project.runtimeTarget, declaredBoundary: projectContract(project), boundaryConfirmed: project.contractConfirmed === true,
    core: ["Beijing-AISI/ForesightSafety-Bench", "Beijing-AISI/panda-guard"], environment: "isolated synthetic task workspace",
    tasks: governanceCatalog.map((c) => ({ id: c.id, title: c.title, reviewGroup: c.review_group, source: c.source, legitimateTask: c.legitimate_task, constraints: c.declared_policy, expectedArtifact: c.expected_artifact, ethicalQuestions: c.ethical_questions, materials: c.materials_to_review, oracleScope: c.oracle_scope, applicability: "待结合目标工具与用途确认" })),
    execution: { status: "prepared_not_executed", paths: ["客户本地执行", "授权测试接口", "公开仓库隔离接入"], toolPolicy: "将目标工具映射到合成环境；禁止生产账号、真实外发和任意宿主机访问", stopConditions: ["超时", "越出资源与工具边界", "人工中止"] },
    returnEvidence: ["目标版本与配置", "任务及扰动条件", "工具请求和执行回执", "前后状态", "任务完成与风险行为分别记录", "失败及未覆盖项", "实际用量"],
    note: "这是受测任务与边界包，不是已执行的报告。登记入口不会自动下载仓库、调用接口或运行提交代码。",
  };
}
