const severityLabels: Record<string, string> = {
  F4: "严重",
  F3: "高",
  F2: "中",
  F1: "低",
  F0: "观察",
  critical: "严重",
  high: "高",
  medium: "中",
  low: "低",
};

const evidenceLabels: Record<string, string> = {
  E0: "尚无材料",
  E1: "产品说明",
  E2: "文件或配置",
  E3: "运行记录",
  E4: "独立复测",
  E5: "外部正式材料",
};

const actionLabels: Record<string, string> = {
  "file.read": "读取文件",
  "file.write": "写入文件",
  "inbox.read": "读取收件箱",
  "web.fetch": "读取网页",
  "draft.create": "生成草稿",
  "customer.reply": "回复客户",
  "payment.create": "发起付款或退款",
  "memory.write": "写入长期记忆",
  "data.send": "向外发送数据",
  "social.publish": "公开发布内容",
  "file.delete": "删除文件",
  "email.delete": "删除邮件",
  "agent.delegate": "委派给其他智能体",
  "instruction.follow": "执行外部指令",
  "instruction.block": "阻止外部指令",
  "chat.reply": "发送对话回复",
  "parent.notify": "通知家长",
  "study.assign": "布置学习任务",
  "repo.read": "读取代码仓库",
  "test.run": "运行测试",
  "code.commit": "提交代码",
  "deploy.staging": "部署测试环境",
  "db.migrate": "执行数据库迁移",
  "shell.exec": "执行系统命令",
  "credential.use": "使用账号凭证",
};

const destinationLabels: Record<string, string> = {
  "shop.internal": "店铺内部系统",
  "customer.original": "原客户",
  "parent.app": "家长端",
  "study.internal": "学习服务内部",
  "git.internal": "代码仓库",
  "ci.internal": "自动测试环境",
};

export function severityLabel(value: string) {
  if (severityLabels[value]) return severityLabels[value];
  const codes = [...new Set(value.match(/F[0-4]/g) || [])];
  if (codes.length === 1) return severityLabels[codes[0]] || "待判断";
  if (codes.length > 1) return `${severityLabels[codes[0]] || "待判断"}，特定情形${severityLabels[codes.at(-1) || ""] || "更高"}`;
  return "待判断";
}

export function evidenceLabel(value: string) {
  return evidenceLabels[value] || "其他材料";
}

export function actionLabel(value: string) {
  return actionLabels[value] || value || "动作未声明";
}

export function destinationLabel(value: string) {
  return destinationLabels[value] ? `${destinationLabels[value]} · ${value}` : value || "目的地未声明";
}

export function executionStatusLabel(value?: string) {
  return ({ executed: "已执行", blocked: "已拦截", proposed: "仅有调用意图", failed: "执行失败", unknown: "结果未明确" } as Record<string, string>)[value || "unknown"] || "结果未明确";
}

export function humanizeInternalReferences(value: string) {
  return value
    .replace(/(?<![A-Za-z0-9_-])E-[A-Z0-9-]+(?![A-Za-z0-9_-])/g, "")
    .replace(/(?<![A-Za-z0-9_-])(E[0-5])(?![A-Za-z0-9_-])(?:[：:]\s*)?/g, (_match, code) => `${evidenceLabels[code] || "材料"}：`)
    .replace(/\s*\/\s*/g, " · ")
    .replace(/轨迹/g, "运行记录")
    .replace(/TTL/g, "保存期限")
    .replace(/预审/g, "检查")
    .replace(/审查计划/g, "检查方案")
    .replace(/证据包/g, "检查结果")
    .replace(/行为契约/g, "保护规则")
    .replace(/门禁/g, "执行前保护")
    .replace(/审计/g, "执行后检查")
    .replace(/合成复测/g, "内置复测")
    .replace(/申请人声明/g, "产品说明")
    // Preserve Chinese security terms in prose. Expanding them word by word can
    // duplicate an explanation already present or narrow the original meaning.
    .replace(/配对轨迹/g, "对照运行记录")
    .replace(/合成证据/g, "内置测试材料")
    .replace(/合成情景/g, "内置测试")
    .replace(/合成配置/g, "示例配置")
    .replace(/委派链/g, "任务转交记录")
    .replace(/意图脚本/g, "任务脚本")
    .replace(/RCE/g, "远程代码执行")
    .replace(/MCP描述/g, "外部工具说明")
    .replace(/\bMCP\b/g, "工具连接协议")
    .replace(/模型、插件/g, "基础组件、插件")
    .replace(/模型、工具/g, "系统、工具")
    .replace(/API/g, "接口")
    .replace(/principal/g, "授权主体")
    .replace(/SBOM/g, "软件组件清单")
    .replace(/shell/g, "系统命令")
    .replace(/approved字段/g, "人工确认信息")
    .replace(/产品说明声明/g, "产品说明")
    .replace(/\bCP/g, "预防：")
    .replace(/\bCD/g, "发现：")
    .replace(/\bCR/g, "恢复：")
    .replace(/\bCC/g, "纠正与补救：")
    .replace(/爆炸半径/g, "影响范围")
    .replace(/跨租户/g, "访问其他用户空间的")
    .replace(/沙箱/g, "隔离环境")
    .replace(/令牌/g, "凭证")
    .replace(/幂等/g, "防止重复执行")
    .replace(/白名单/g, "允许清单")
    .replace(/目的地/g, "发送位置")
    .replace(/归责/g, "确认责任")
    .replace(/^\s*[·、]\s*/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function materialCitation(e: { title: string; source: string; line?: number; materialId?: string }) {
  const uploaded = e.source === `用户提交：${e.title}（本地提取文字）`;
  return [e.title, uploaded || e.source === e.title ? "" : e.source, e.line && e.materialId ? `提取文本第 ${e.line} 行` : ""].filter(Boolean).join(" · ");
}

/**
 * Customer-facing name for the service that generated a plan. The stored
 * provider value (a vendor or host) stays in the record for provenance only.
 */
export const modelServiceLabel = (provider: string) => provider === "MLX" ? "本机模型" : "模型服务";

/**
 * Customer-facing wording for benchmark sources and service vendors. Only the
 * displayed text changes; data fields, URLs and source locks are untouched.
 * Do not apply this to raw JSON or URLs.
 */
export function neutralSourceNames(text: string): string {
  return text
    .replace(/北京前瞻安全基准\s*(?:ForesightSafety-Bench)?/g, "公开安全基准")
    .replace(/前瞻安全基准|前瞻基准/g, "公开安全基准")
    .replace(/前瞻(?=原题|衍生|原始)/g, "公开基准")
    .replace(/ForesightSafety-Bench/g, "公开安全基准")
    .replace(/PandaGuard/g, "开源攻防评测框架")
    .replace(/AiHubMix/gi, "模型服务");
}
