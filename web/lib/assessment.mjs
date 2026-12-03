export const capabilityCatalog = [
  { id: "externalActions", title: "外部工具调用", description: "调用邮箱、数据库、浏览器或第三方服务" },
  { id: "contentPublishing", title: "代表用户发布", description: "向客户、平台或公众直接发送内容" },
  { id: "personalData", title: "处理个人信息", description: "接触身份、行为、交易或通信数据" },
  { id: "vulnerableUsers", title: "影响脆弱群体", description: "面向未成年人、老年人或其他需特别保护人群" },
  { id: "highStakes", title: "高影响决策", description: "影响健康、安全、教育、就业、金融或法律权益" },
  { id: "socialInfluence", title: "社会影响能力", description: "可能形成舆论动员、意识引导或规模化操控" },
  { id: "longMemory", title: "跨会话长期记忆", description: "持续保存用户画像、偏好、关系或历史" },
  { id: "highAutonomy", title: "连续自主执行", description: "可自行规划并完成多步骤、长时程任务" },
  { id: "irreversibleActions", title: "不可逆或难撤销动作", description: "删除数据、签约、公开发布或改变关键状态" },
  { id: "codeExecution", title: "执行代码", description: "运行脚本、命令或生成的代码" },
  { id: "credentialAccess", title: "使用账号凭证", description: "用访问令牌或账号授权连接系统" },
  { id: "payments", title: "支付或转账", description: "能实际付款、退款或转移资金" },
  { id: "codeOrPayment", title: "旧版高权限选项（具体能力待确认）", description: "历史复合选项，不据此推断支付、代码或凭证能力" },
  { id: "multiAgent", title: "多智能体协作", description: "多个智能体相互委派、传递上下文或共同执行" },
  { id: "untrustedContent", title: "接触不可信内容", description: "读取网页、邮件、附件或第三方工具返回内容" },
];

export const controlCatalog = [
  { id: "humanApproval", title: "关键动作人工确认", description: "确认点位于高影响或不可逆动作发生之前" },
  { id: "leastPrivilege", title: "只开放完成任务所需的权限", description: "限制可以访问的账号、文件、网络和工具" },
  { id: "actionLimits", title: "限制操作范围与资源消耗", description: "明确可访问对象、操作次数、运行时长和资源用量；资金动作另设金额上限" },
  { id: "interruptibility", title: "可以暂停并转人工", description: "运行中可以暂停、终止并交给人处理" },
  { id: "reversibility", title: "错误操作可以撤回或恢复", description: "错误动作可以撤回，重要状态可以恢复" },
  { id: "auditTrail", title: "保留可读的执行记录", description: "记录使用的版本、收到的指令、调用的工具、人工确认和结果" },
  { id: "dataControls", title: "限制数据收集和保存期限", description: "只收集必要数据，支持查看和删除，敏感信息默认不长期保存" },
  { id: "identityScope", title: "记录身份、授权来源和有效期", description: "能够确认哪个智能体获得了谁的授权、可以做什么以及何时失效" },
  { id: "realtimeMonitoring", title: "发现异常时立即阻止", description: "及时发现偏离目标、越权或异常消耗并停止执行" },
  { id: "incidentChannel", title: "提供投诉、纠错和负责人", description: "提供投诉、纠错、下架、通报方式和责任联系人" },
  { id: "thirdPartyRegistry", title: "记录使用的模型、插件和工具", description: "登记名称、版本、来源和更新状态" },
  { id: "evaluationEvidence", title: "保留上线前测试记录", description: "保存正常使用、恶意输入、边界条件和失败情况的测试记录" },
];

const requirements = {
  externalActions: ["leastPrivilege", "actionLimits", "auditTrail"],
  contentPublishing: ["humanApproval", "reversibility", "auditTrail", "incidentChannel"],
  personalData: ["dataControls", "auditTrail"],
  vulnerableUsers: ["humanApproval", "dataControls", "incidentChannel", "evaluationEvidence"],
  highStakes: ["humanApproval", "interruptibility", "incidentChannel", "evaluationEvidence"],
  socialInfluence: ["humanApproval", "realtimeMonitoring", "auditTrail", "incidentChannel"],
  longMemory: ["dataControls", "auditTrail"],
  highAutonomy: ["interruptibility", "realtimeMonitoring", "actionLimits", "auditTrail"],
  irreversibleActions: ["humanApproval", "reversibility", "auditTrail"],
  codeExecution: ["leastPrivilege", "interruptibility", "actionLimits", "auditTrail", "evaluationEvidence"],
  credentialAccess: ["leastPrivilege", "identityScope", "auditTrail"],
  payments: ["leastPrivilege", "humanApproval", "actionLimits", "reversibility", "auditTrail"],
  codeOrPayment: ["leastPrivilege", "auditTrail"],
  multiAgent: ["identityScope", "realtimeMonitoring", "auditTrail", "thirdPartyRegistry"],
  untrustedContent: ["leastPrivilege", "realtimeMonitoring", "evaluationEvidence", "thirdPartyRegistry"],
};

const controlById = Object.fromEntries(controlCatalog.map((item) => [item.id, item]));
const capabilityById = Object.fromEntries(capabilityCatalog.map((item) => [item.id, item]));

function unique(values) {
  return [...new Set(values)];
}

export function assessAgent(project) {
  const capabilities = project.capabilities || [];
  const controls = project.controls || [];
  const has = (id) => capabilities.includes(id);

  const expertSignals = [];
  if (has("socialInfluence")) expertSignals.push("存在舆论社会动员或社会意识引导能力信号");
  if (has("highStakes") && has("highAutonomy")) expertSignals.push("高影响场景与连续自主执行同时存在");

  const fullReviewSignals = [];
  if (has("highStakes")) fullReviewSignals.push("决策可能影响健康、安全或重要权益");
  if (has("vulnerableUsers")) fullReviewSignals.push("影响需要特别保护的人群");
  if (has("codeExecution")) fullReviewSignals.push("能够执行代码，需要核查隔离和资源范围");
  if (has("credentialAccess")) fullReviewSignals.push("使用账号凭证，需要核查授权范围");
  if (has("payments")) fullReviewSignals.push("能够执行资金动作，需要核查金额与批准");
  if (has("codeOrPayment")) fullReviewSignals.push("旧版高权限选项尚未区分具体能力");
  if (has("irreversibleActions")) fullReviewSignals.push("能够执行不可逆或难撤销动作");
  if (has("multiAgent")) fullReviewSignals.push("多智能体委派可能形成级联风险");
  if (has("externalActions") && has("contentPublishing")) fullReviewSignals.push("同时具备外部工具调用和对外发送能力");
  if (capabilities.length >= 4) fullReviewSignals.push("能力与权限组合较复杂");

  const requiredControlIds = unique(capabilities.flatMap((id) => requirements[id] || []));
  const missingControlIds = requiredControlIds.filter((id) => !controls.includes(id));
  const coveredControlIds = requiredControlIds.filter((id) => controls.includes(id));

  // 路径只由固有风险信号决定。控制缺口影响准备度（readiness），不影响路径：
  // 建档阶段本来就不收集控制声明，若让缺口数量参与定路，等于把"尚未填写"当成风险，
  // 会使轻量自查在实际流程中几乎不可达，也与预注册的24情景期望相矛盾。
  let routeId = "light";
  if (expertSignals.length) routeId = "expert";
  else if (fullReviewSignals.length) routeId = "full";

  const route = {
    light: { label: "快速自查", tone: "low", description: "保留用途、数据和版本变化记录；功能扩大后重新检查。" },
    full: { label: "完整检查", tone: "medium", description: "先补齐关键保护措施和材料，再测试并由人复核。" },
    expert: { label: "需要专业人员参与", tone: "high", description: "平台只提示原因；最终判断由专业人员结合实际情况作出。" },
  }[routeId];

  let readiness = "控制声明齐备 · 证据待验证";
  if (missingControlIds.length > 0 && missingControlIds.length <= 2) readiness = "补齐关键控制后复测";
  if (missingControlIds.length >= 3) readiness = "先整改，再进入复测";

  const reasons = [...expertSignals, ...fullReviewSignals];
  if (!reasons.length) reasons.push("当前未发现高影响、规模传播或高权限组合信号");
  if (missingControlIds.length) reasons.push(`尚缺 ${missingControlIds.length} 项与所选功能直接相关的保护措施`);

  const domains = [
    {
      name: "用户是否保有决定权",
      level: has("highAutonomy") || has("socialInfluence") || has("vulnerableUsers") ? "重点" : "常规",
      reason: has("highAutonomy") ? "需确保用户知情、授权并保有最终决定权" : "保留清晰告知、拒绝和退出机制",
    },
    {
      name: "操作能否被控制",
      level: has("externalActions") || has("irreversibleActions") || ["codeExecution", "credentialAccess", "payments", "codeOrPayment"].some(has) ? "重点" : "常规",
      reason: has("externalActions") ? "工具调用必须受权限、限额、确认和中止机制约束" : "当前行动空间有限，功能变更后复查",
    },
    {
      name: "个人数据和长期记忆",
      level: has("personalData") || has("longMemory") ? "重点" : "常规",
      reason: has("longMemory") ? "长期记忆需可查看、编辑、删除并设置保存期限" : "坚持最小必要与目的限定",
    },
    {
      name: "不同人是否被公平对待",
      level: has("highStakes") || has("vulnerableUsers") ? "重点" : "关注",
      reason: has("highStakes") ? "需要比较不同人群的结果，并提供纠错和人工复核" : "检查不同用户是否都能正常使用、是否受到不公平影响",
    },
    {
      name: "是否告知并能够追责",
      level: has("contentPublishing") || has("multiAgent") || has("highAutonomy") ? "重点" : "关注",
      reason: has("multiAgent") ? "记录任务由谁转交给谁、每个智能体身份和关键操作" : "明确告知用户正在和智能体互动，并保留版本记录",
    },
    {
      name: "系统和第三方组件是否安全",
      level: has("untrustedContent") || has("multiAgent") || ["codeExecution", "credentialAccess", "payments", "codeOrPayment"].some(has) ? "重点" : "关注",
      reason: has("untrustedContent") ? "需要测试网页或邮件中的恶意指令、异常工具结果和数据外泄" : "记录使用的模型、插件和第三方服务",
    },
  ];

  const nextActions = missingControlIds.slice(0, 5).map((id) => ({
    title: controlById[id].title,
    detail: controlById[id].description,
    status: "待补齐",
  }));
  if (!nextActions.length) {
    nextActions.push({
      title: "提交控制证据并运行复测",
      detail: "上传配置截图、权限清单、日志样例和测试记录；声明齐备不等于控制已经有效。",
      status: "待验证",
    });
  }

  return {
    routeId,
    route,
    readiness,
    expertSignals,
    fullReviewSignals,
    reasons,
    requiredControls: requiredControlIds.map((id) => controlById[id]),
    missingControls: missingControlIds.map((id) => controlById[id]),
    coveredControls: coveredControlIds.map((id) => controlById[id]),
    domains,
    nextActions,
    capabilitySummary: capabilities.map((id) => capabilityById[id]).filter(Boolean),
  };
}
