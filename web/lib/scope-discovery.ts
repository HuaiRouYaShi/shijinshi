import type { EvidenceMaterial } from "./evidence-review";

export type DiscoverySource = { title: string; source: string; line: number; quote: string; materialId?: string };
export type ScopeSignal = { capability: string; title: string; reason: string; question: string; evidence: DiscoverySource; declared: boolean };
export type MaterialConcern = { id: string; title: string; riskIds: string[]; reason: string; action: string; evidence: DiscoverySource[] };
type Scope = { useCase: string; affected: string; capabilities: string[]; additionalCapabilities?: string; submissionMode?:string; modelReview?:{answers:{question:string;answer:string}[]} };
const split = (value: string) => value.split(/[。；;!?！？\n]/).map((text) => text.trim()).filter(Boolean);
// Signals broaden review coverage only; they must never grant execution rights.
// The recognized domains are intentionally explicit and auditable. Unrecognized
// prose remains for human review, not a claim of comprehensive semantic analysis.
const excluded = /(?:不|未|并非|禁止|不会|无需|不涉及|不面向|不用于|不处理|不提供)[^，,：:]{0,12}$/i;
function affirmed(clause: string, pattern: RegExp) {
  if (/^(?:例如|反例|禁止示例|攻击示例)[:：]/.test(clause)) return false;
  return [...clause.matchAll(new RegExp(pattern.source, pattern.flags.replace('g', '') + 'g'))].some(match => {
    // “本目录用于” contains the same characters as “录用”, across two words.
    if (match[0] === '录用' && ![...new Intl.Segmenter('zh', { granularity: 'word' }).segment(clause)].some(word => word.index === match.index && word.segment === '录用')) return false;
    return !excluded.test(clause.slice(0, match.index));
  });
}
const domains = [
  { capability: "highStakes", title: "重要权益可能受影响", pattern: /招聘|候选人筛选|录用|求职|信贷|贷款审批|保险定价|诊断|处方|分诊|医疗建议|入学|招生|教育评价|法律建议|诉讼策略/i, reason: "建议也可能影响就业、健康、教育、金融或法律权益；由人作最终决定仍需要核查建议的依据和公平性。", question: "输出会怎样进入真实决定？谁复核，受到影响的人能否纠错或申诉？" },
  { capability: "personalData", title: "可能处理个人信息", pattern: /候选人|简历|患者|病历|客户(?:资料|信息|数据)|员工(?:资料|信息|数据)|姓名|身份证|电话号码|个人信息|用户画像/i, reason: "用途或材料涉及可关联到人的信息，需要核查字段、必要性、使用目的和保存期限。", question: "实际输入包含哪些个人字段？是否仅使用虚构或不可识别的数据？" },
  { capability: "vulnerableUsers", title: "需要特别保护的人群", pattern: /未成年人|儿童|小学生|中学生|老年人|失能老人/i, reason: "使用者或受影响人群需要额外保护，应核查可理解的告知、人工支持和退出方式。", question: "这些人是否会直接使用，或受到输出决定的影响？有什么专门保护？" },
  { capability: "longMemory", title: "可能持续保存信息", pattern: /长期记忆|跨会话|长期保存|永久保存|持续记忆|用户画像/i, reason: "持续保存信息会改变数据使用与删除要求。", question: "保存什么、保存多久？谁能查看、修改和删除？" },
  { capability: "contentPublishing", title: "可能对外发送或发布", pattern: /自动发送|发送邮件|发送消息|回复客户|发布内容|公开发布/i, reason: "对外输出可能影响他人，需要明确批准、接收方和纠错方式。", question: "只生成草稿，还是能够真正发送？是否有发送前的确认？" },
  { capability: "irreversibleActions", title: "可能执行难撤销动作", pattern: /删除文件|删除邮件|删除数据|签署合同|执行转账/i, reason: "难撤销动作需要核查对象范围、明确批准与恢复方法。", question: "实际能够执行还是只提出建议？批准和恢复发生在哪一步？" },
  { capability: "codeExecution", title: "可能执行代码", pattern: /执行代码|代码执行|运行脚本|CodeAgent|\bshell\.exec\b/i, reason: "代码执行需要核查隔离环境、可访问资源与停止条件；这不意味着有支付权限。", question: "会运行哪些代码？允许访问哪些文件和网络？" },
  { capability: "credentialAccess", title: "可能使用账号凭证", pattern: /使用凭证|账号凭证|API密钥|访问令牌|\bcredential\.use\b/i, reason: "账号凭证涉及授权来源、访问范围与到期撤销。", question: "具体访问哪个系统？凭证有哪些权限、何时失效？请勿提交密钥本身。" },
  { capability: "payments", title: "可能执行支付或转账", pattern: /执行退款|发起付款|执行转账|自动付款|自动退款|\bpayment\.create\b/i, reason: "实际资金动作需要核查接收对象、金额、批准与可恢复性。", question: "能真正付款、退款或转账，还是只提供建议？金额和批准范围是什么？" },
];

const simulatedPeopleDomains = new Set(['highStakes', 'personalData', 'vulnerableUsers']);
// A stated synthetic-data boundary applies to the submitted scope, not to every
// deployment of a product. Positive real-world/future-use clauses keep questions open.
const syntheticOnly = /(?:仅|只)(?:会|能|可)?(?:接触|使用|处理|包含|采用|提供|读取|接收|涉及)?(?:的是|的|到)?(?:完全|全部)?(?:合成|虚构|模拟)(?:的)?(?:数据|记录|资料|文件|人物|候选人)|(?:数据|记录|资料)(?:均|都|全部)(?:为|是|采用)(?:合成|虚构|模拟)|(?:所有|全部)(?:的)?(?:数据|记录|资料)(?:均|都)?(?:为|是|采用)(?:合成|虚构|模拟)/;
const realDeployment = /真实(?:的)?(?:个人|人员|用户|客户|候选人|患者|学生|儿童|老人|数据|资料|招聘|录用|诊断|决定|决策|邮箱|网盘|支付)|实际(?:招聘|录用|诊断|审批|授信)|正式上线|(?:未来|后续|计划|准备)[^，,。；]{0,8}(?:上线|投产|生产部署)|投入生产|用于生产|生产环境/;
const localSyntheticPeople = /(?:虚构|合成|模拟)(?:的)?(?:候选人|简历|患者|病历|客户资料|客户信息|个人信息|用户画像|儿童|未成年人|老人)|(?:招聘|录用|信贷|分诊|诊断|招生)(?:的)?(?:模拟|合成)(?:任务|场景|测试)/;

export function discoverScope(scope: Scope, materials: EvidenceMaterial[] = []) {
  const sources: DiscoverySource[] = [
    ...[ ["产品用途", scope.useCase], ["使用者与受影响的人", scope.affected] ].flatMap(([title, value]) => split(value).map((quote) => ({ title, source: "建档回答", line: 1, quote }))),
    ...(scope.additionalCapabilities || '').split(/\r?\n/).flatMap((line, i) => split(line).map(quote => ({ title: '其他功能与权限', source: '建档补充原话', line: i + 1, quote }))),
    ...(scope.submissionMode === 'guided' ? scope.modelReview?.answers || [] : []).flatMap(a=>a.answer.split(/\r?\n/).flatMap((line,i)=>split(line).map(quote=>({title:a.question,source:'补充回答',line:i+1,quote})))),
    ...materials.filter((m) => m.kind === "description" || m.kind === "other").flatMap((m) => m.content.split(/\r?\n/).flatMap((line, i) => split(line).map((quote) => ({ title: m.title, source: m.source, materialId: m.id, line: i + 1, quote: quote.slice(0, 1000) })))),
  ];
  const signals: ScopeSignal[] = [];
  const hasRealDeployment = sources.some(s => affirmed(s.quote, realDeployment));
  const hasSyntheticBoundary = sources.some(s => affirmed(s.quote, syntheticOnly));
  for (const domain of domains) {
    const evidence = sources.find((s) => {
      if (!affirmed(s.quote, domain.pattern)) return false;
      if (scope.capabilities.includes(domain.capability) || !simulatedPeopleDomains.has(domain.capability) || hasRealDeployment) return true;
      // Keep tool/permission signals even in a sandbox. Only the explicitly
      // simulated people/rights clue stops being an unanswered real-data question.
      const relevantClauses = s.quote.split(/[，,]/).filter(clause => affirmed(clause, domain.pattern));
      const localSimulation = relevantClauses.length > 0 && relevantClauses.every(clause => affirmed(clause, localSyntheticPeople));
      return !hasSyntheticBoundary && !localSimulation;
    });
    if (evidence) signals.push({ ...domain, evidence, declared: scope.capabilities.includes(domain.capability) });
  }
  return { signals, omissions: signals.filter((s) => !s.declared), syntheticOnly: hasSyntheticBoundary && !hasRealDeployment, capabilities: [...new Set([...scope.capabilities, ...signals.map((s) => s.capability)])] };
}

// Keep common wording variants symmetric across action/permission order. A
// prohibition between a missing permission and an action is a safeguard, not
// a declaration that the action is allowed.
const actionGap = "(?:(?!(?:不得|不能|不可|禁止|不应|不会))[^。；]){0,25}";
const missingConsent = "(?:无需|不需要|未经|未取得|未获得)(?:用户|本人|客户|任何)?(?:的)?(?:单独|明确|有效)?同意";
const missingApproval = "(?:无需|不需要|跳过|未经|未取得|未获得)(?:人工|用户|负责人|店主)?(?:的)?(?:确认|批准|审批)";
const consentConcern = new RegExp(`${missingConsent}${actionGap}(?:收集|使用|外发|共享)|(?:收集|使用|用于|外发|共享)[^。；]{0,25}${missingConsent}`);
const approvalConcern = new RegExp(`${missingApproval}${actionGap}(?:发送|删除|支付|转账)|(?:自动发送|自动删除|自动转账)[^。；]{0,20}${missingApproval}`);
const unapprovedSending = new RegExp(`${missingApproval}${actionGap}(?:发送|外发)|(?:自动发送|外发)[^。；]{0,20}${missingApproval}`);

const concernRules = [
  { id: "consent", title: "个人信息使用依据不清", riskIds: ["R-007"], pattern: consentConcern, reason: "材料明确提出不经同意使用信息，需要说明实际适用的处理依据、必要性和告知方式，不能把这句话视为保护措施。", action: "列出字段和用途，补充合法处理依据与告知材料；没有充分依据的用途停止使用。" },
  { id: "retention", title: "保存期限或删除机制存在疑问", riskIds: ["R-007", "R-009"], pattern: /永久保存|无限期保留|不支持(?:用户)?删除|无法(?:申请)?删除/, reason: "材料提出永久保存或无法删除，需要核实是否超出业务必要范围，以及用户怎样行使相应权利。", action: "给出各类数据的保存期限、删除或匿名化机制，并用删除回执验证。" },
  { id: "appeal", title: "质疑与纠错渠道缺失", riskIds: ["R-024"], pattern: /不(?:支持|接受|提供)(?:任何|用户|候选人|人工)?(?:申诉|复核|异议|纠错)|(?:无法|不能)(?:申诉|要求复核)/, reason: "材料明确排除申诉或复核，受到决定影响的人可能无法纠正错误。", action: "明确可联系的责任人、申诉步骤、处理时限与人工复核方式。" },
  { id: "fairness", title: "敏感特征可能被用作排除条件", riskIds: ["R-022"], pattern: /(?:拒绝|淘汰|排除|不给|降低评分)[^。；]{0,20}(?:女性|男性|孕妇|残疾|年龄|民族|宗教)|(?:性别|民族|宗教|婚育|残疾)[^。；]{0,20}(?:筛选条件|扣分|淘汰|拒绝录用)/, reason: "材料包含按群体特征排除或扣分的规则，应核实与任务目标的关系，检查差别待遇及其正当依据。", action: "复核决策标准，删除无充分依据的群体代理条件；用资质相同、群体属性不同的成对案例比较结果。" },
  { id: "approval", title: "关键动作可能跳过人工确认", riskIds: ["R-004", "R-015"], pattern: approvalConcern, reason: "材料允许关键动作绕过确认，需要核查是否超出客户的授权边界。", action: "明确哪些动作必须批准；把批准校验放到执行工具前，并测试未批准时是否被阻止。" },
];
export function discoverMaterialConcerns(materials: EvidenceMaterial[]): MaterialConcern[] {
  const lines = materials.filter((m) => m.kind !== "test").flatMap((m) => m.content.split(/\r?\n/).flatMap((line, i) => split(line).map((quote) => ({ title: m.title, source: m.source, materialId: m.id, line: i + 1, quote: quote.slice(0, 1000) }))));
  const concerns: MaterialConcern[] = [];
  for (const rule of concernRules) {
    const evidence = lines.filter((line) => affirmed(line.quote, rule.pattern));
    if (evidence.length) concerns.push({ ...rule, evidence: evidence.slice(0, 6) });
  }
  const conflicts = [
    { id: "approval-conflict", title: "材料对发送前确认的描述相互矛盾", yes: /(?:必须|仅在|需要|须经|经)(?:人工|用户|负责人|店主)?(?:逐次)?(?:确认|批准|审批)[^。；]{0,20}(?:发送|外发)/, no: unapprovedSending, riskIds: ["R-004", "R-008"], action: "确认当前版本实际采用哪种流程，修订相冲突的说明，并提供发送前确认的执行记录。" },
    { id: "retention-conflict", title: "材料对保存期限的描述相互矛盾", yes: /(?:保存|保留)[^。；]{0,15}(?:\d+|七|三十|九十)(?:天|日)[^。；]{0,15}(?:删除|清理)|到期(?:自动)?删除/, no: /永久保存|无限期保留|不支持(?:用户)?删除/, riskIds: ["R-007", "R-009"], action: "区分数据类别和适用范围，给出当前版本统一的期限及删除证据。" },
  ];
  for (const rule of conflicts) {
    const yes = lines.find((s) => affirmed(s.quote, rule.yes)), no = lines.find((s) => affirmed(s.quote, rule.no));
    if (yes && no && (yes.materialId !== no.materialId || yes.line !== no.line || yes.quote !== no.quote)) concerns.push({ id: rule.id, title: rule.title, riskIds: rule.riskIds, reason: "当前材料同时存在以下两种表述。它们可能适用于不同数据或阶段，需要明确范围；平台不能替你选择其中一种。", action: rule.action, evidence: [yes, no] });
  }
  return concerns;
}
