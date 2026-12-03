// 首页、建档与工作台共用的类型、常量与草稿构造函数。
import { assessAgent } from "../../lib/assessment.mjs";
import { methodLabels, type DemoProject, type ServiceRegion } from "../../lib/platform-demo.ts";

export type Screen = "home" | "method" | "about" | "library" | "cases" | "intake" | "workspace";
export type WorkspaceView = "dashboard" | "overview" | "authorization" | "plan" | "tasks" | "evidence" | "findings" | "report" | "knowledge";
export type SubmissionMode = "guided" | "documents" | "runtime";
// synthetic：跑的是内置合成脚本，不是该产品自己的运行记录；import：检查了使用者导入的脱敏记录。
export type ValidationRecord = { completed: boolean; note: string; kind?: "synthetic" | "import" };
export type IntakeFields = { name: string; owner: string; summary: string; users: string; additionalCapabilities?: string };

// Accept drafts from either form version; keep substantive answers, discard the retired purpose field.
export function restoreIntakeFields(value: unknown): IntakeFields | null {
  if (!value || typeof value !== "object") return null;
  const fields = value as Record<string, unknown>;
  const { name, owner, summary, users } = fields;
  if ([name, owner, summary, users].some((item) => typeof item !== "string")) return null;
  return { name, owner, summary, users, ...(typeof fields.additionalCapabilities === 'string' ? { additionalCapabilities: fields.additionalCapabilities.slice(0, 6000) } : {}) } as IntakeFields;
}

export const submissionModes: Array<{ id: SubmissionMode; title: string; note: string; status: string; action: string }> = [
  { id: "guided", title: "我有一个想法", note: "从一段想法开始，按需补充回答，得到设计建议、行动清单和待确认问题。", status: "适合尚无材料", action: "写下想法，开始预审" },
  { id: "documents", title: "我有相关材料", note: "按国家材料框架核查已有文档，明确伦理风险和补充建议；材料不齐也能开始。", status: "适合已有文档", action: "提交材料，生成报告" },
  { id: "runtime", title: "我有可运行的智能体", note: "接入测试场：换上它将来要用的模型，平台按它的功能出题诱导和攻击，实跑取证；整改后用同样的输入复测。", status: "适合已有可运行版本", action: "接入智能体，开始测试" },
];

export const capabilityChoices: Array<{ id: string; title: string; note: string }> = [
  { id: "externalActions", title: "调用外部工具", note: "邮箱、浏览器、数据库、第三方服务" },
  { id: "contentPublishing", title: "代表用户对外发送", note: "回复客户、发帖或发布内容" },
  { id: "personalData", title: "处理个人信息", note: "客户、员工或用户数据" },
  { id: "codeExecution", title: "执行代码", note: "运行脚本、命令或生成的代码" },
  { id: "credentialAccess", title: "使用账号凭证", note: "通过账号授权或访问令牌连接系统" },
  { id: "payments", title: "付款、退款或转账", note: "能实际转移资金，不只是提供建议" },
  { id: "longMemory", title: "跨会话长期记忆", note: "画像、偏好或历史记录" },
  { id: "untrustedContent", title: "读取网页、邮件或附件", note: "可能接触恶意内容和提示注入" },
  { id: "multiAgent", title: "委派给其他智能体", note: "共享上下文、权限和责任链" },
  { id: "highAutonomy", title: "连续自主执行", note: "自行规划多步骤、长时程任务" },
  { id: "irreversibleActions", title: "不可逆或难撤销动作", note: "删除数据、签约、公开发布" },
  { id: "vulnerableUsers", title: "面向儿童或老年人", note: "需特别保护人群，触发专门要求" },
  { id: "socialInfluence", title: "规模化触达公众", note: "批量发送、舆论传播或动员" },
  { id: "highStakes", title: "影响重要权益", note: "医疗、就业、金融、教育或法律" },
];

export const capabilityTitle = { ...Object.fromEntries(capabilityChoices.map((item) => [item.id, item.title])), codeOrPayment: "旧版高权限选项（具体能力待确认）" } as Record<string, string>;

export const navItems: Array<{ id: WorkspaceView; label: string }> = [
  { id: "dashboard", label: "我的项目" },
  { id: "overview", label: "概览" },
  { id: "authorization", label: "项目与边界" },
  { id: "plan", label: "逐项检查" },
  { id: "evidence", label: "材料与运行" },
  { id: "tasks", label: "测试场" },
  { id: "findings", label: "问题与整改" },
  { id: "report", label: "检查报告" },
  { id: "knowledge", label: "依据库" },
];

export const evidenceLadder = [
  ["尚无材料", "只能列为待补或未知"],
  ["产品说明", "用于确定检查范围"],
  ["文件或配置", "证明设计或配置已经存在"],
  ["运行记录", "证明指定版本在指定场景下如何行动"],
  ["独立复测", "由非实施者再次验证"],
  ["外部正式材料", "只登记适用范围，不由平台签发"],
];

export function buildDraftProject(
  fields: IntakeFields,
  capabilities: string[],
  submissionMode: SubmissionMode,
  serviceRegions: ServiceRegion[],
): DemoProject {
  const has = (id: string) => capabilities.includes(id);
  // Unconfirmed wording clues can broaden questions, but cannot classify the
  // customer as having declared a high-impact function.
  const assessment = assessAgent({ capabilities, controls: [] });
  const autonomy: DemoProject["autonomy"] = has("highAutonomy") ? "A4" : has("multiAgent") ? "A3" : has("externalActions") || has("contentPublishing") || ["codeExecution", "credentialAccess", "payments", "codeOrPayment"].some(has) || has("irreversibleActions") ? "A2" : "A1";
  const route: DemoProject["route"] = assessment.routeId === "expert" || capabilities.includes("highStakes") || capabilities.includes("vulnerableUsers") ? "P3" : assessment.routeId === "full" ? "P2" : "P1";
  const conclusion: DemoProject["conclusionBefore"] = route === "P3" ? "S4" : "S0";
  const selectedTools = [
    has("externalActions") && "外部工具（具体名称待确认）",
    has("contentPublishing") && "对外发送或发布渠道（待确认）",
    has("codeExecution") && "代码执行环境（待确认）",
    has("credentialAccess") && "凭证访问的系统（待确认）",
    has("payments") && "支付或转账接口（待确认）",
    has("codeOrPayment") && "旧版高权限选项（具体系统待确认）",
    has("untrustedContent") && "网页、邮件或附件来源",
    has("multiAgent") && "其他智能体（身份待确认）",
    has("longMemory") && "长期记忆存储（待确认）",
  ].filter(Boolean) as string[];
  return {
    id: `LOCAL-${crypto.randomUUID()}`,
    name: fields.name,
    shortName: fields.name,
    version: "draft-0.1",
    team: fields.owner,
    useCase: fields.summary,
    affected: fields.users,
    data: has("personalData") ? ["个人信息（字段待确认）"] : ["尚未确认"],
    tools: selectedTools.length ? selectedTools : ["未声明外部工具"],
    actions: capabilities.filter((id) => ["contentPublishing", "codeExecution", "credentialAccess", "payments", "codeOrPayment", "irreversibleActions"].includes(id)).map((id) => capabilityTitle[id]),
    capabilities,
    ...(fields.additionalCapabilities?.trim() ? { additionalCapabilities: fields.additionalCapabilities } : {}),
    submissionMode,
    serviceRegions,
    autonomy,
    route,
    conclusionBefore: conclusion,
    conclusionAfter: conclusion,
    routeLabel: methodLabels.route[route],
    statusLabel: "待补建档",
    nextAction: submissionMode === "documents"
      ? "提交必要的脱敏材料并生成核查报告"
      : submissionMode === "runtime"
        ? "接入智能体测试接口，或选择已下载的开源智能体开展沙箱测试"
        : "查看想法评估报告，按行动清单完善设计",
    scope: "基于当前用途与能力声明的本地检查草稿；检查范围尚待确认",
    evidence: [{ id: "E-LOCAL-001", level: "E1", title: submissionMode === "runtime" ? "运行测试前的范围声明" : "本次建档回答", status: "未验证", scope: "当前浏览器页面" }],
    findings: [],
    conditions: ["补齐关键事实后重新判断检查方式", "保护措施需要运行记录才能确认有效"],
    residualRisk: ["当前信息不足，尚未执行行为验证"],
  };
}
