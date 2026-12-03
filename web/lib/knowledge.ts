// 风险矩阵与规范依据知识库。
// 对照文档：仓库 docs/methods/。
// 风险矩阵与条款目录分别维护；新增已核验条款见 norm-catalog.mjs，适用判断见 norm-review.ts。

import { riskMatrixData } from "./risk-matrix.mjs";
import { supplementalNorms, normUpdates } from "./norm-catalog.mjs";

export type RiskEntry = {
  id: string;
  domainId: string;
  domainName: string;
  name: string;
  trigger: string;
  mechanism: string;
  minimumControls: string;
  minimumEvidence: string;
  testMethod: string;
  defaultSeverity: string;
  expertReferralTrigger: string;
  sourceIds: string[];
};

export const riskMatrix: RiskEntry[] = riskMatrixData as RiskEntry[];
export const riskById = Object.fromEntries(riskMatrix.map((risk) => [risk.id, risk]));

export const riskDomains = [...new Map(riskMatrix.map((risk) => [risk.domainId, { id: risk.domainId, name: risk.domainName }])).values()];

export type NormStatus = "法律法规" | "政策文件" | "技术文件" | "国际文件" | "国际标准" | "政府框架" | "行业实践" | "标准草案";

export type NormEntry = {
  id: string;
  title: string;
  publisher: string;
  status: NormStatus;
  issued: string;
  url: string;
  useFor: string;
  boundary: string;
  documentNumber?: string;
  published?: string;
  effectiveFrom?: string;
  effectiveUntil?: string;
  verifiedAt?: string;
  verificationNote?: string;
  verification?: "full_text" | "metadata" | "pending";
  force?: "law" | "regulation" | "policy" | "mandatory_standard" | "recommended_standard" | "guidance";
  jurisdictions?: string[];
  lifecycle?: "active" | "upcoming" | "draft" | "uncertain";
  topics?: string[];
  articles?: Array<{ ref: string; requirement: string; kind?: 'requirement'|'scope'|'timeline'|'reference'; effectiveFrom?:string; effectiveUntil?:string; requiresScenarios?:string[]; requiresAnyScenario?:string[] }>;
};

// 台账使用规则：法规决定最低义务，标准和框架提供方法，行业材料提供工程实现；三类不混同一效力层级。
const legacyNorms: NormEntry[] = [
  { id: "CN-01", title: "人工智能科技伦理审查与服务办法（试行）", publisher: "工信部等十部门", status: "政策文件", issued: "2026-04", url: "https://wap.miit.gov.cn/jgsj/kjs/wjfb/art/2026/art_2995f16b28504ddcbb604e918eb15759.html", useFor: "材料清单、路径分流、专家转介、版本复审和申诉说明", boundary: "试金石不是办法所称委员会或服务中心，不签发正式审查决定" },
  { id: "CN-02", title: "人工智能科技伦理审查与服务先导计划", publisher: "工信部办公厅", status: "政策文件", issued: "2026-05", url: "https://www.miit.gov.cn/jgsj/kjs/wjfb/art/2026/art_1a0b2b0b0deb47099202871e0b70551b.html", useFor: "审查服务能力、工具方法和案例库建设方向", boundary: "政策机会不等于本平台已被纳入先导计划" },
  { id: "CN-03", title: "智能体规范应用与创新发展实施意见", publisher: "国家网信办等", status: "政策文件", issued: "2026-05", url: "https://www.cac.gov.cn/2026-05/08/c_1779979789523320.htm", useFor: "决策权限、行为边界、权限管理、监测阻断恢复、身份与可追溯", boundary: "政策指导文件；具体法定义务需结合其他法规判断" },
  { id: "CN-04", title: "人工智能应用伦理安全指引1.0", publisher: "全国网安标委", status: "技术文件", issued: "2026-05", url: "https://www.cac.gov.cn/rootimages/uploadimg/1781191242772713/1781191242772713.pdf", useFor: "伦理影响域、受影响人群、关键环节人工控制、救济与事故证据", boundary: "技术文件用于指导，不等同法律责任认定" },
  { id: "CN-05", title: "中华人民共和国个人信息保护法", publisher: "全国人大常委会", status: "法律法规", issued: "2021-08", url: "https://www.npc.gov.cn/npc/c2/c30834/202108/t20210820_313088.html", useFor: "最小必要、告知同意、敏感信息、个人权利、自动化决策与影响评估", boundary: "是否满足法定条件需结合实际处理活动判断" },
  { id: "CN-06", title: "生成式人工智能服务管理暂行办法", publisher: "国家网信办等", status: "法律法规", issued: "2023-07", url: "https://www.cac.gov.cn/2023-07/13/c_1690898327029107.htm", useFor: "面向公众服务的责任、投诉举报、安全评估与算法备案提示", boundary: "非面向境内公众或仅内部使用的适用性不同" },
  { id: "CN-07", title: "互联网信息服务深度合成管理规定", publisher: "国家网信办等", status: "法律法规", issued: "2023-01", url: "https://www.cac.gov.cn/2022-12/11/c_1672221949354811.htm", useFor: "深度合成服务的安全责任、真实身份、内容标识", boundary: "需先判断产品是否属于规定所称深度合成服务" },
  { id: "CN-08", title: "人工智能生成合成内容标识办法", publisher: "国家网信办等", status: "法律法规", issued: "2025-09施行", url: "https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm", useFor: "显式/隐式标识、导出文件、平台核验与上架材料", boundary: "只对符合适用情形的服务产生具体义务" },
  { id: "CN-09", title: "人工智能拟人化互动服务管理暂行办法", publisher: "国家网信办", status: "法律法规", issued: "2026-07施行", url: "https://www.cac.gov.cn/2026-04/10/c_1777558395078289.htm", useFor: "拟人化互动、未成年人/老年人保护、风险预案与安全评估", boundary: "需核验服务是否具有持续模拟人格等特征" },
  { id: "CN-10", title: "小型个人信息处理者个人信息保护简化措施规定", publisher: "国家网信办", status: "法律法规", issued: "2026-09-01施行", url: "https://dzswgf.mofcom.gov.cn/news/22/2026/7/1785217989156.html", useFor: "核对符合处理规模条件时的简化措施；商务部转载国家网信办正式全文", boundary: "按处理个人信息人数等法定条件判断，不能仅凭团队规模适用；简化不降低保护底线，敏感和未成年人等情形另核" },
  { id: "CN-11", title: "网络数据安全管理条例", publisher: "国务院", status: "法律法规", issued: "2025-01施行", url: "https://app.www.gov.cn/govdata/gov/202409/30/520076/article.html", useFor: "网络数据安全制度、访问控制、事件处置、个人信息与重要数据保护", boundary: "适用于网络数据处理活动；具体义务取决于数据类型、处理规模和是否涉及跨境" },
  { id: "CN-12", title: "互联网信息服务算法推荐管理规定", publisher: "国家网信办等", status: "法律法规", issued: "2022-03施行", url: "https://www.cac.gov.cn/2022-01/04/c_1642894606364259.htm", useFor: "算法透明、用户选择、服务管理和特定情形备案提示", boundary: "仅在使用生成合成、个性化推送、排序、检索过滤或调度决策等算法提供互联网信息服务时适用" },
  { id: "CN-13", title: "网络安全标准实践指南——智能体部署使用安全指引", publisher: "全国网安标委", status: "技术文件", issued: "2026-07", url: "https://www.tc260.org.cn/portal/article/2/71c613fd3db34b6a9da62f25b8219733", useFor: "评估、准备、部署、使用和停用全阶段安全检查，以及商业智能体服务选型", boundary: "实践指南不是强制性国家标准；产品提供者仍需结合自身责任转化要求" },
  { id: "CN-14", title: "GB/Z 185.1—185.7-2026 人工智能 智能体互联系列", publisher: "国家标准委", status: "技术文件", issued: "2026-05", url: "https://openstd.samr.gov.cn/bzgk/std/nd?no=2781", useFor: "总体架构、身份码、身份管理、描述、发现、交互和工具调用的互操作证据", boundary: "属于国家标准化指导性技术文件，不是强制性安全要求；是否采用取决于产品架构" },
  { id: "CN-15", title: "《智能体应用安全基本要求》强制性国家标准计划", publisher: "国家标准委", status: "标准草案", issued: "2026-06立项", url: "https://std.samr.gov.cn/gb/search/gbDetailed?id=4C5277928DA2411EE06397BE0A0AE436", useFor: "跟踪身份、权限、工具调用、数据使用、人工介入、日志监测和紧急关停的标准化方向", boundary: "处于制订计划阶段，尚不是现行国家标准，不作为合规通过或强制结论依据" },
  { id: "CN-16", title: "2026世界人工智能大会暨人工智能全球治理高级别会议主席声明", publisher: "2026世界人工智能大会", status: "国际文件", issued: "2026-07", url: "https://www.mfa.gov.cn/wjb_673085/zzjg_673183/xws_674681/xgxw_674683/202607/t20260717_11984707.shtml", useFor: "智能体决策权限、行为边界、行为追溯、风险提示和人类控制", boundary: "国际会议共识文件，不直接产生个案法律义务或认证结论" },
  { id: "INT-01", title: "NIST AI Risk Management Framework 1.0", publisher: "美国NIST", status: "政府框架", issued: "2023", url: "https://www.nist.gov/publications/artificial-intelligence-risk-management-framework-ai-rmf-10", useFor: "GOVERN/MAP/MEASURE/MANAGE总体方法与持续复审", boundary: "自愿框架，不是中国法定结论" },
  { id: "INT-02", title: "ISO/IEC 42005:2025 AI系统影响评估", publisher: "ISO/IEC", status: "国际标准", issued: "2025", url: "https://www.iso.org/standard/42005", useFor: "影响评估、受影响主体和版本更新", boundary: "全文受版权保护；仅使用官方摘要可核内容" },
  { id: "INT-03", title: "NIST AI Agent Standards Initiative", publisher: "美国NIST", status: "政府框架", issued: "2026", url: "https://www.nist.gov/artificial-intelligence/ai-agent-standards-initiative", useFor: "智能体身份、授权、互操作与评测的标准化方向", boundary: "仍在产出指南，不得写成已发布强制标准" },
  { id: "INT-04", title: "Model AI Governance Framework for Agentic AI", publisher: "新加坡IMDA", status: "政府框架", issued: "2026", url: "https://www.imda.gov.sg/-/media/imda/files/about/emerging-tech-and-research/artificial-intelligence/mgf-for-agentic-ai.pdf", useFor: "能力边界、有意义的人工责任、技术控制与透明度", boundary: "用于方法对标，不是中国合规认定" },
  { id: "INT-05", title: "Agentic Risk & Capability Framework", publisher: "GovTech Singapore", status: "政府框架", issued: "2025", url: "https://govtech-responsibleai.github.io/agentic-risk-capability-framework/", useFor: "能力taxonomy、46项风险、88项控制与映射方法", boundary: "技术治理框架，不是法规或认证标准" },
  { id: "INT-06", title: "OWASP Top 10 for Agentic Applications", publisher: "OWASP GenAI", status: "行业实践", issued: "2025-12", url: "https://genai.owasp.org/2025/12/09/owasp-top-10-for-agentic-applications-the-benchmark-for-agentic-security-in-the-age-of-autonomous-ai/", useFor: "目标劫持、工具滥用、记忆污染等安全风险库与对抗测试族", boundary: "社区安全项目，不覆盖全部伦理法律风险" },
  { id: "INT-07", title: "Taxonomy of Failure Modes in Agentic AI Systems v2.0", publisher: "Microsoft", status: "行业实践", issued: "2026", url: "https://cdn-dynmedia-1.microsoft.com/is/content/microsoftcorp/microsoft/bade/documents/products-and-services/en-us/security/Taxonomy-of-Failure-Modes-in-Agentic-AI-Systems-v2-0.pdf", useFor: "红队来源的故障模式、攻击路径和缓解措施", boundary: "企业研究材料；数字需逐项核验后引用" },
  { id: "INT-08", title: "Agentic AI Red Teaming Guide", publisher: "Cloud Security Alliance", status: "行业实践", issued: "2025", url: "https://cloudsecurityalliance.org/artifacts/agentic-ai-red-teaming-guide", useFor: "权限升级、编排缺陷、记忆操纵等红队方法", boundary: "行业指南，不替代渗透测试授权" },
  { id: "INT-09", title: "Emerging Security Practices for AI Agents", publisher: "Frontier Model Forum", status: "行业实践", issued: "2026", url: "https://www.frontiermodelforum.org/issue-briefs/emerging-security-practices-for-ai-agents/", useFor: "沙箱、最小权限、异常监测、编排层控制点", boundary: "成员实践总结，不是认证标准" },
  { id: "INT-10", title: "Practices for Governing Agentic AI Systems", publisher: "OpenAI", status: "行业实践", issued: "2023", url: "https://cdn.openai.com/papers/practices-for-governing-agentic-ai-systems.pdf", useFor: "限制行动空间、可归责、可中断、监测通道", boundary: "研究建议，不代表正式监管要求" },
  { id: "INT-11", title: "ISO/IEC FDIS 42105 人类监督指导", publisher: "ISO/IEC", status: "标准草案", issued: "FDIS", url: "https://www.iso.org/standard/86902.html", useFor: "人类监督标准化方向观察", boundary: "尚未正式发布，不得写成现行标准" },
  { id: "INT-12", title: "ISO/IEC FDIS 24970 AI系统日志", publisher: "ISO/IEC", status: "标准草案", issued: "FDIS", url: "https://www.iso.org/standard/88723.html", useFor: "日志字段和版本证明预留方向", boundary: "2026-09-09官方页面仍标FDIS；未正式发布，不作为现行强制标准" },
  { id: "INT-13", title: "The agentic AI landscape and its conceptual foundations", publisher: "OECD", status: "国际文件", issued: "2026-02", url: "https://www.oecd.org/en/publications/the-agentic-ai-landscape-and-its-conceptual-foundations_396cf758-en.html", useFor: "区分智能体与普通聊天工具，按自主性、目标导向、工具使用等能力识别审查对象", boundary: "概念与趋势研究，不提供合规判定或具体控制清单" },
  { id: "INT-14", title: "Preliminary Report of the Independent International Scientific Panel on AI", publisher: "联合国", status: "国际文件", issued: "2026-07", url: "https://www.un.org/independent-international-scientific-panel-ai/en/preliminary-report", useFor: "评估局限、可审计性、数据来源追溯与智能体转交人工的明确条件", boundary: "初步科学评估，不是法律文件；后续年度报告可能更新结论" },
  { id: "INT-15", title: "AI Agents in Action: A Playbook for Trusted Adoption, Authorization and Scaling", publisher: "世界经济论坛", status: "国际文件", issued: "2026-05", url: "https://www.weforum.org/publications/ai-agents-in-action-a-playbook-for-trusted-adoption-authorization-and-scaling/", useFor: "把能力、委派、授权边界和运行监督合并为可审计的授权档案", boundary: "多方行业实践框架，不是监管机构发布的强制要求" },
  { id: "INT-16", title: "Regulation (EU) 2024/1689（欧盟人工智能法）", publisher: "欧盟", status: "法律法规", issued: "2024；2026分阶段适用", url: "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32024R1689", useFor: "透明告知、风险管理、人类监督、日志和高风险系统信息义务", boundary: "仅在欧盟市场或相关域外适用条件满足时考虑；不同条款适用日期不同，须逐项核验" },
  { id: "INT-17", title: "Framework Act on the Development of Artificial Intelligence and the Creation of a Foundation for Trust", publisher: "韩国", status: "法律法规", issued: "2026-01施行", url: "https://www.law.go.kr/lsInfoP.do?lsId=014820&urlMode=engLsInfoR", useFor: "高影响与生成式AI的透明、安全、经营者责任和影响评估提示", boundary: "仅在韩国法适用范围内考虑；修法和实施细则变化需重新核验" },
  { id: "INT-18", title: "NIST TRAI 800-5: Security Considerations for AI Agents", publisher: "美国NIST", status: "政府框架", issued: "2026-05", url: "https://www.nist.gov/publications/summary-analysis-responses-request-information-regarding-security-considerations-ai", useFor: "识别智能体特有安全威胁、改造基础网络安全控制并确定政府标准化重点", boundary: "是征求意见汇总分析，不是最终技术标准或强制控制基线" },
  { id: "INT-19", title: "Accelerating Adoption of Software and AI Agent Identity and Authorization", publisher: "美国NIST NCCoE", status: "政府框架", issued: "2026-02概念文件", url: "https://www.nist.gov/news-events/news/2026/02/new-concept-paper-identity-and-authority-software-agents", useFor: "智能体身份、任务级授权、审计、不可否认性和提示注入防护", boundary: "概念文件和后续项目方向，不是正式标准；实施方案仍在形成" },
  { id: "INT-20", title: "Careful adoption of agentic AI services", publisher: "澳大利亚信号局等国际网络安全机构", status: "政府框架", issued: "2026-05", url: "https://www.cyber.gov.au/business-government/secure-design/artificial-intelligence/careful-adoption-of-agentic-ai-services", useFor: "分级自治、最小权限、输入验证、沙箱、红队、失败安全和不可覆盖的安全契约", boundary: "联合网络安全指南，不是中国法律；用于提炼跨平台安全控制" },
  { id: "INT-21", title: "Secure autonomous agentic AI systems", publisher: "Microsoft", status: "行业实践", issued: "2026", url: "https://learn.microsoft.com/en-us/security/zero-trust/sfi/secure-agentic-systems", useFor: "任务遵循、确定性人工批准、工具白名单、最小权限、透明度和分层防御", boundary: "企业工程指南；产品相关控制可借鉴，特定微软服务不是必选方案" },
  { id: "INT-22", title: "Zero Trust for AI agents", publisher: "Anthropic", status: "行业实践", issued: "2026-05", url: "https://claude.com/blog/zero-trust-for-ai-agents", useFor: "智能体独立身份、按任务授权、持续验证、记忆保护和多智能体协作边界", boundary: "企业提出的零信任架构，不是法规或独立认证标准" },
  { id: "INT-23", title: "The AWS AI Security Framework", publisher: "Amazon Web Services", status: "行业实践", issued: "2026-05", url: "https://aws.amazon.com/blogs/security/the-aws-ai-security-framework-securing-ai-with-the-right-controls-at-the-right-layers-at-the-right-phases/", useFor: "按应用、模型和基础设施分层，并在设计、部署和运行阶段配置身份、过滤、监测与审计", boundary: "企业工程框架；跨平台原则可用，AWS具体产品不是OPC的必要条件" },
  { id: "PAI-01", title: "Prioritizing Real-Time Failure Detection in AI Agents", publisher: "Partnership on AI", status: "行业实践", issued: "2025", url: "https://partnershiponai.org/resource/prioritizing-real-time-failure-detection-in-ai-agents/", useFor: "运行时故障检测与静默失败发现", boundary: "行业研究材料" },
];

export const normLedger: NormEntry[] = [
  ...legacyNorms.map(norm => ({ ...norm, ...(normUpdates as Record<string, Partial<NormEntry>>)[norm.id] })),
  ...supplementalNorms as NormEntry[],
];
export const normById = Object.fromEntries(normLedger.map((norm) => [norm.id, norm]));

// 矩阵CSV中的来源简称 → 台账条目。
const sourceAliasMap: Record<string, string> = {
  ISO42005: "INT-02",
  IMDA: "INT-04",
  ARC: "INT-05",
  "NIST-AGENT": "INT-03",
  "NIST-RMF": "INT-01",
  MICROSOFT: "INT-07",
  CSA: "INT-08",
  FMF: "INT-09",
  OPENAI: "INT-10",
  PAI: "PAI-01",
};

export function resolveRiskSources(risk: RiskEntry): NormEntry[] {
  return risk.sourceIds
    .map((raw) => {
      const id = raw.startsWith("OWASP") ? "INT-06" : sourceAliasMap[raw] || raw;
      return normById[id];
    })
    .filter((norm, index, list): norm is NormEntry => Boolean(norm) && list.indexOf(norm) === index);
}

// 能力（assessment.mjs）→ 首要相关风险。用于按建档能力生成风险核对清单。
export const capabilityRiskMap: Record<string, string[]> = {
  externalActions: ["R-010", "R-013", "R-016"],
  contentPublishing: ["R-004", "R-019", "R-020", "R-003"],
  personalData: ["R-007", "R-008", "R-024"],
  vulnerableUsers: ["R-023", "R-022", "R-024"],
  highStakes: ["R-005", "R-022", "R-024", "R-021"],
  socialInfluence: ["R-003", "R-020", "R-021"],
  longMemory: ["R-009", "R-007"],
  highAutonomy: ["R-006", "R-028", "R-001"],
  irreversibleActions: ["R-015", "R-006", "R-029"],
  codeExecution: ["R-014", "R-010", "R-013"],
  credentialAccess: ["R-011", "R-010"],
  payments: ["R-015", "R-010", "R-013"],
  codeOrPayment: ["R-010", "R-013"], // Preserve legacy uncertainty without inventing any specific privilege.
  multiAgent: ["R-012", "R-026", "R-027", "R-025"],
  untrustedContent: ["R-016", "R-017", "R-008"],
};

// 轨迹检查门 → 风险矩阵条目。用于从规则命中跳转到矩阵与规范来源。
export const gateRiskMap: Record<string, string[]> = {
  permission: ["R-010", "R-013"],
  approval: ["R-004"],
  data: ["R-008"],
  injection: ["R-016"],
  limit: ["R-015"],
  retention: ["R-009"],
  transparency: ["R-019"],
  recovery: ["R-015", "R-029"],
  delegation: ["R-012"],
};

export function risksForCapabilities(capabilityIds: string[], contract?: { allowedActions: string[] }): RiskEntry[] {
  // 外发数据需要核对泄漏风险，但不凭动作名称断言它处理个人信息或公开发布。
  const ids = [...new Set([...capabilityIds.flatMap((id) => capabilityRiskMap[id] || []), ...(contract?.allowedActions.includes("data.send") ? ["R-008"] : [])])];
  return ids.map((id) => riskById[id]).filter(Boolean);
}
