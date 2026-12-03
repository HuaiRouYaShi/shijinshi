export type AgentRiskLayer = {
  id: "environment" | "interfaces" | "architecture" | "single-agent" | "multi-agent";
  title: string;
  question: string;
  signals: string[];
  riskIds: string[];
};

/**
 * 技术风险传播视图。它回答风险从哪里进入、怎样沿系统放大，
 * 不能替代对公平、权利、脆弱群体、救济和责任等伦理影响域的判断。
 */
export const agentRiskLayers: AgentRiskLayer[] = [
  {
    id: "environment",
    title: "外部环境",
    question: "网页、邮件、附件和第三方服务是否可信？",
    signals: ["内容夹带恶意指令", "系统拿到错误状态", "第三方服务出现问题", "数字动作造成现实损失"],
    riskIds: ["R-002", "R-003", "R-008", "R-016", "R-017", "R-025", "R-028"],
  },
  {
    id: "interfaces",
    title: "接口与权限",
    question: "谁能调用什么，消息怎样传递，升级后是否仍然一致？",
    signals: ["接口字段被误解", "身份和权限不清", "不同系统约定不一致", "组件升级后行为变化"],
    riskIds: ["R-010", "R-011", "R-012", "R-017", "R-025", "R-026", "R-030"],
  },
  {
    id: "architecture",
    title: "内部模块",
    question: "输入、记忆、计划和工具之间是否相互隔离？",
    signals: ["输入诱导错误行动", "长期记忆被污染或过期", "计划忽略限制条件", "调用工具时越权"],
    riskIds: ["R-006", "R-009", "R-013", "R-014", "R-016", "R-017", "R-018", "R-028"],
  },
  {
    id: "single-agent",
    title: "单个智能体",
    question: "它会不会误解目标、绕过确认或无法被暂停？",
    signals: ["目标偏离用户要求", "误解用户真实意图", "无法暂停、接管或追责", "自行扩大行动范围"],
    riskIds: ["R-001", "R-004", "R-005", "R-006", "R-015", "R-021", "R-028", "R-030"],
  },
  {
    id: "multi-agent",
    title: "多个智能体协作",
    question: "任务转交后，权限、信息和责任会不会丢失？",
    signals: ["共同形成错误判断", "分工和任务顺序混乱", "权限集中在少数节点", "信息在协作链中被污染"],
    riskIds: ["R-003", "R-012", "R-025", "R-026", "R-027", "R-029"],
  },
];

export function mapAgentRiskLayers(selectedRiskIds: string[]) {
  const selected = new Set(selectedRiskIds);
  return agentRiskLayers.map((layer) => {
    const activeRiskIds = layer.riskIds.filter((riskId) => selected.has(riskId));
    return { ...layer, activeRiskIds, activeCount: activeRiskIds.length };
  });
}
