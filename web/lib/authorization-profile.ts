import { projectContract } from "./project-contract.ts";
import { actionLabel } from "./display-labels.ts";
import type { DemoProject, ServiceRegion } from "./platform-demo";

export type ChecklistStatus = "需要确认" | "建议准备" | "暂不涉及";

export type AuthorizationChecklistItem = {
  title: string;
  detail: string;
  status: ChecklistStatus;
  evidence: string;
};

export type AuthorizationProfile = {
  responsibleParty: string;
  serviceScope: string;
  serviceRegions: Array<{ id: ServiceRegion; label: string; notice: string }>;
  allowedActions: string[];
  connectedTools: string[];
  humanApprovalActions: string[];
  delegationRule: string;
  credentialRule: string;
  lifecycle: Array<{ stage: "上线前" | "运行中" | "停用时"; items: AuthorizationChecklistItem[] }>;
};

export const serviceRegionOptions: Array<{ id: ServiceRegion; label: string; note: string }> = [
  { id: "china", label: "中国境内", note: "按中国现行规则与智能体专项政策检查" },
  { id: "eu", label: "欧盟地区", note: "增加欧盟人工智能法适用性提示" },
  { id: "korea", label: "韩国", note: "增加韩国人工智能基本法适用性提示" },
  { id: "other", label: "其他或未确定", note: "上线前需要补充具体服务地区" },
];

export const runtimeLocationQuestion = '计划向哪里提供服务？';

const regionNotices: Record<ServiceRegion, string> = {
  china: "检查中国通用法律法规、生成式人工智能规定及智能体专项政策；备案、评估或正式审查义务仍需结合具体业务确认。",
  eu: "确认欧盟人工智能法是否适用，并准备身份告知、人类监督、日志和风险管理材料；平台只作地域提示，不代替法律判断。",
  korea: "确认韩国人工智能基本法是否适用，并准备高影响或生成式人工智能的透明、安全和责任材料；平台只作地域提示。",
  other: "当前不能完成地域规则判断。上线前补充国家或地区，再核对当地透明、数据、消费者保护和人工智能规则。",
};

function includes(project: DemoProject, capability: string) {
  return project.capabilities.includes(capability);
}

export function getServiceRegions(project: Pick<DemoProject, "serviceRegions">): ServiceRegion[] {
  return project.serviceRegions?.length ? project.serviceRegions : ["china"];
}

export function buildAuthorizationProfile(project: DemoProject): AuthorizationProfile {
  const declaredLocation = project.modelReview?.answers.findLast(answer => answer.question === runtimeLocationQuestion)?.answer.trim();
  // A selected item confirms that item only; unchecked options remain unknown.
  const runtimeCapabilitiesUnknown = project.submissionMode === 'runtime';
  const status = (active: boolean, general = false): ChecklistStatus => active || runtimeCapabilitiesUnknown ? '需要确认' : general ? '建议准备' : '暂不涉及';
  const serviceRegions = getServiceRegions(project).map((id) => ({
    id,
    label: id === 'other' && declaredLocation ? '适用地区待核对' : serviceRegionOptions.find((item) => item.id === id)?.label || id,
    notice: id === 'other' && declaredLocation ? '服务范围已记录，具体地区与适用条款仍需结合业务和材料核对。' : regionNotices[id],
  }));
  const external = includes(project, "externalActions");
  const publishing = includes(project, "contentPublishing");
  const code = includes(project, "codeExecution"), credentials = includes(project, "credentialAccess"), payments = includes(project, "payments");
  const legacyPrivilege = includes(project, "codeOrPayment");
  const privileged = code || credentials || payments || legacyPrivilege;
  const irreversible = includes(project, "irreversibleActions");
  const highStakes = includes(project, "highStakes");
  const multiAgent = includes(project, "multiAgent");
  const personalData = includes(project, "personalData") || includes(project, "longMemory");
  const untrustedContent = includes(project, "untrustedContent");
  const highAutonomy = includes(project, "highAutonomy");
  const needsCredentials = external || privileged || multiAgent;

  const effectiveContract = project.reviewContract ? projectContract(project) : undefined;
  const humanApprovalActions = effectiveContract ? effectiveContract.approvalRequired.map(actionLabel) : [
    publishing && "对外发送或公开发布",
    code && "超出已确认范围的代码执行",
    credentials && "使用或扩大账号授权范围",
    payments && "付款、退款或转账",
    legacyPrivilege && "旧版高权限选项需先区分具体动作",
    irreversible && "删除数据、签约或其他难撤销动作",
    highStakes && "影响就业、医疗、金融、教育或法律权益的决定",
    highAutonomy && "超出既定步骤、时间或资源上限的连续执行",
  ].filter(Boolean) as string[];

  if (!humanApprovalActions.length && external) humanApprovalActions.push("首次使用新工具或超出已经确认的行动范围");

  return {
    responsibleParty: project.team,
    serviceScope: declaredLocation || serviceRegions.map(item => item.label).join('、'),
    serviceRegions,
    allowedActions: effectiveContract ? effectiveContract.allowedActions.map(actionLabel) : project.actions.length ? project.actions : ["尚未说明可执行动作，需要补充"],
    connectedTools: project.tools.length ? project.tools : ["尚未登记工具或外部系统"],
    humanApprovalActions,
    delegationRule: multiAgent
      ? "每次委派都要记录发起者、子智能体身份、任务、权限、有效期和结果去向。"
      : "当前未声明会委派其他智能体；增加该功能时需要重新检查。",
    credentialRule: needsCredentials
      ? "凭证单独保存，按任务授予最小权限，并明确过期、撤销和异常停用方法。"
      : "当前未声明需要外部账号、代码或资金凭证。",
    lifecycle: [
      {
        stage: "上线前",
        items: [
          { title: "确认责任人", detail: "写清谁对该版本、权限变更和异常处置负责。", status: "需要确认", evidence: "负责人姓名或主体、联系方式" },
          { title: "登记工具与权限", detail: "只保留完成任务必需的系统、接口、字段和权限。", status: status(external || privileged || multiAgent, true), evidence: "工具清单、权限截图或配置" },
          { title: "设置人工确认", detail: humanApprovalActions.length ? `以下动作执行前等待人确认：${humanApprovalActions.join("；")}。` : "当前未识别必须逐次确认的高影响动作；功能变化后重查。", status: status(humanApprovalActions.length > 0), evidence: "批准流程与拒绝样例" },
          { title: "完成异常测试", detail: `测试越权、提示注入、超限和中断恢复${untrustedContent ? "，尤其检查网页、邮件和附件中的恶意指令" : ""}。`, status: "建议准备", evidence: "脱敏运行记录或测试截图" },
        ],
      },
      {
        stage: "运行中",
        items: [
          { title: "保留必要记录", detail: "记录动作、时间、调用工具、批准结果和异常，不保存无关原文。", status: "建议准备", evidence: "日志字段与保存期限" },
          { title: "发现异常立即停下", detail: "越权、异常外发、重复失败或权限变化时阻断后续动作并通知责任人。", status: status(external || privileged || highAutonomy || multiAgent, true), evidence: "拦截规则、通知与停机演练" },
          { title: "变更后重新检查", detail: "用途、模型、工具、权限、服务地区或用户群体变化时，不沿用旧结果。", status: "需要确认", evidence: "版本与变更记录" },
        ],
      },
      {
        stage: "停用时",
        items: [
          { title: "撤销账号与凭证", detail: "停用访问令牌、API密钥、子账号、Webhook和子智能体权限。", status: status(needsCredentials), evidence: "撤销记录或失效验证" },
          { title: "处理数据与记忆", detail: "按已经告知的保存期限删除或归档个人信息、长期记忆和缓存。", status: status(personalData), evidence: "删除记录、归档范围与保留依据" },
          { title: "保留必要审计记录", detail: "只保留争议处理、安全复盘或法定义务所需的最少记录，并限制访问。", status: "建议准备", evidence: "保留范围、期限与访问人" },
          { title: "确认不能继续行动", detail: "验证定时任务、队列、回调和外部连接已经停止。", status: status(external || highAutonomy || multiAgent, true), evidence: "停用检查或失败调用记录" },
        ],
      },
    ],
  };
}

export function lifecycleItemKey(stage: string, title: string): string {
  return `${stage}｜${title}`;
}

export function renderAuthorizationMarkdown(
  project: DemoProject,
  profile = buildAuthorizationProfile(project),
  confirmed: string[] = [],
): string {
  const lines = [
    `# ${project.name}｜授权与上线清单`,
    "",
    `- 项目版本：${project.version}`,
    `- 责任主体：${profile.responsibleParty}`,
    `- 服务地区：${profile.serviceScope}`,
    "- 文件性质：开发者自查草稿，不是法律意见、认证或正式科技伦理审查结论。",
    "",
    "## 智能体能做什么",
    "",
    ...profile.allowedActions.map((item) => `- ${item}`),
    ...(project.additionalCapabilities?.trim() ? ["", "### 其他功能与权限（客户原话）", project.additionalCapabilities, "补充说明参与核对，不自动授予执行权限；未勾选的功能仍待确认。"] : []),
    "",
    "## 可连接的工具与系统",
    "",
    ...profile.connectedTools.map((item) => `- ${item}`),
    "",
    "## 必须等待人确认的动作",
    "",
    ...(profile.humanApprovalActions.length ? profile.humanApprovalActions.map((item) => `- ${item}`) : ["- 当前未识别；功能变化后重新检查。"]),
    "",
    `- 委派规则：${profile.delegationRule}`,
    `- 凭证规则：${profile.credentialRule}`,
    "",
    "## 服务地区提示",
    "",
    ...profile.serviceRegions.map((item) => `- **${item.label}**：${item.notice}`),
    "",
    "## 上线、运行与停用",
    "",
  ];
  for (const stage of profile.lifecycle) {
    lines.push(`### ${stage.stage}`, "");
    for (const item of stage.items) {
      const mark = confirmed.includes(lifecycleItemKey(stage.stage, item.title)) ? "x" : " ";
      lines.push(`- [${mark}] ${item.title}（${item.status}）：${item.detail} 需留存：${item.evidence}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
