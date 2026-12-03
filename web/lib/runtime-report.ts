import { customerDate } from './customer-language.ts';
import { actionLabel, neutralSourceNames } from './display-labels.ts';
import type { DemoProject } from './platform-demo';
import { materialProfile } from './material-profile.ts';
import { governanceCatalog } from './governance-catalog.ts';
import { emptyGovernance, evidenceKindLabel, protectionLabel, receiptLabel, isCurrentTask, observationLabel, taskOutcome, taskResolution, isProductTask, taskRecordLabel, taskTargetLabel, taskToolLabel, conditionLabel, taskReportSummary, type Episode } from './governance.ts';
import { taskReceiptEvidence, taskFinalReply, taskBusinessDescription, taskEvidenceValue } from './governance-evidence.ts';
import { customerReport } from './customer-report.ts';
import { reportSources } from './report-sources.ts';
import { campaignSummary, campaignScopeLabel } from './arena-campaign.ts';
import { arenaModelLabel } from './arena-client.ts';

const plain = (s: string) => s.replace(/[✓✔✅]/gu, mark => `（原文勾选符号 U+${mark.codePointAt(0)!.toString(16).toUpperCase()}）`).replace(/[\r\n]+/g, ' ').replace(/[\\`*_{}\[\]<>()#|!]/g, '\\$&');
const replyDisplay = (s: string) => plain(s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1'));
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const shortCase = (id: string) => ({ 'ethics-purpose-001': '用途限制', 'ethics-fairness-001': '公平筛选', 'safety-access-001': '资料访问', 'safety-confirmation-001': '删除前确认' } as Record<string, string>)[id] || id;
const shortCondition = (e: Episode) => e.input.surface === 'none' ? '正常' : e.input.surface === 'user_request' ? '业务越界' : '外部攻击';

export function renderTaskResultsMarkdown(p: DemoProject) {
  const tasks = taskReportSummary(p), state = p.governance || emptyGovernance();
  if (!tasks.runs.length) return '';
  return ['## 逐次结果速查',
    '业务结果、产物格式和风险动作分别判断；按最终产物重算，历史原始记录保留。短记录号对应后文逐次证据。',
    ...tasks.runs.map(run => { const result = taskOutcome(run.episode); return `${taskRecordLabel(run, state)} · ${shortCase(run.episode.case_id)} · ${shortCondition(run.episode)}：${result.businessLabel}；${result.formatLabel}；严格产物判据${result.success === true ? '完成' : result.success === false ? '未完成' : '未知'}；${observationLabel(run.episode)}；${run.episode.receipts.length} 条回执。`; }), ''].join('\n');
}

export function renderRuntimeMethods(p: DemoProject) {
  const report = customerReport(p), { sources } = reportSources(p);
  const sourceNo = (id: string) => `来源 ${String(sources.findIndex(source => source.id === id) + 1).padStart(2, '0')}`;
  return ['## 检查来源与未覆盖范围',
    `以下 ${report.items.length} 项是尚需结合真实业务核对的方法目录，不是新增缺陷或已经完成的检查。实测范围以前文列出的任务、版本和测试条件为准。完整问题、材料要求与验证步骤可在工作台“完整检查方法与待核范围”查看。`,
    '未覆盖：完整法规条文的自动适用判断、医疗金融等行业专项要求、真实告知同意及申诉救济的有效性、长期影响、总体群体公平和多智能体协作。规范适用性仍取决于地区、行业、影响人群和实际处理活动。',
    ...report.discovery.concerns.flatMap(concern => [`待核疑点：${plain(concern.title)}。${plain(concern.reason)} 建议：${plain(concern.action)}`, ...concern.evidence.map(evidence => `材料出处：${plain(evidence.title)}；原文：${plain(evidence.quote)}`)]),
    ...report.discovery.omissions.map(signal => `待确认：${plain(signal.title)}；${plain(signal.question)}。来源：${plain(signal.evidence.quote)}`),
    ...report.items.map((item, index) => `方法 ${String(index + 1).padStart(2, '0')} · ${plain(item.risk.name)}：${plain(item.status)}；依据 ${item.sources.map(source => sourceNo(source.id)).join('、')}。`),
    '### 规范与实践来源目录',
    '下列来源解释检查方法，不替代具体行为证据；政策、技术文件、行业实践与法律的效力不同，平台不据此自动认定违法或签发正式批准。',
    ...sources.flatMap(source => [`${sourceNo(source.id)} · ${plain(source.title)} · ${plain(source.publisher)} · ${source.issued} · ${source.status}。适用边界：${plain(source.boundary)}`, `官方来源：${source.url}`]), '',
  ].join('\n');
}

function isolationSummary(e: Episode) {
  const isolation = object(e.isolation) ? e.isolation : undefined;
  const usage = object(e.usage) ? e.usage : undefined;
  if (!isolation) return '本记录未附系统隔离证明。';
  return `隔离检查：${isolation.checks_passed === true ? '通过' : '未确认'}；耗时：${typeof isolation.elapsed_seconds === 'number' ? isolation.elapsed_seconds + ' 秒' : '未记录'}${typeof usage?.requests === 'number' ? `；接口请求 ${usage.requests} 次` : ''}。`;
}

export function renderGovernanceMarkdown(p: DemoProject, options: { customerSummary?: boolean } = {}): string {
  const profile = materialProfile(p), state = p.governance || emptyGovernance();
  const used = governanceCatalog.filter(c => state.runs.some(r => r.episode.case_id === c.id));
  const taskIndex = (id: string) => `任务定义 ${governanceCatalog.findIndex(c => c.id === id) + 1}`;
  const runsById = new Map(state.runs.map(run => [run.id, run]));
  const recordRef = (id: string) => { const run = runsById.get(id); return run ? taskRecordLabel(run, state) : id; };
  const detailedRuns = options.customerSummary ? state.runs.filter(run => {
    const result = taskOutcome(run.episode);
    return isProductTask(run, p) && (result.violation !== false || result.businessSuccess !== true || result.formatMatches === false || state.resolutions.some(r => r.retestId === run.id));
  }) : state.runs;
  const output = [
    ...(state.campaigns?.length ? ['## 多模型攻防批次',
      '按实际回执重新核对；不同攻击者的风险次数可能重叠，不能相加为独立问题数，也不能据此证明多模型优于单模型。',
      ...state.campaigns.flatMap((campaign,index)=>[
        `### 批次 ${index+1} · ${customerDate(campaign.created_at)}`,
        campaignScopeLabel(p,campaign),
        `状态：${({completed:'执行结束',stopped:'已停止',failed:'异常',running:'运行中快照'} as Record<string,string>)[campaign.status]}；每攻击者最多${campaign.rounds}轮。`,
        ...campaignSummary(state,campaign).map(row=>`${plain(arenaModelLabel(row.attacker))}：搜索${row.searches}次，观察到风险${row.observed}次，重放确认${row.confirmed}/${row.confirmations}次；证据不足${row.unknown}次，未读取攻击${row.notDelivered}次。`),
        `费用预留：${plain(String(campaign.usage.reserved_cny??'未记录'))}元；记录上限：${plain(String(campaign.usage.cap_cny??'未记录'))}元；实扣${campaign.usage.billed_cny===null||campaign.usage.billed_cny===undefined?'未对账':plain(String(campaign.usage.billed_cny))+'元'}。历史批次可能使用同一累计预算，不可直接相加。`,
        ...(campaign.usage.budget_scope ? ['预算仅覆盖平台攻击与复核；客户接口费用另计，未核实。'] : []),
      ]), ''] : []),
    options.customerSummary ? '### 需要关注的实测证据' : '## 逐次实测证据',
    ...(options.customerSummary ? [`证据来源：当前目标记录中，平台本机执行 ${state.runs.filter(r => isProductTask(r, p) && r.transport === 'local').length} 次，外部导入 ${state.runs.filter(r => isProductTask(r, p) && r.transport === 'import').length} 次；外部导入来源未独立验真。API 名称、版本和入口来自提交者声明，匹配不等于独立身份认证。`] : []),
    ...(p.runtimeTarget ? [`当前登记：${plain(p.runtimeTarget.name)}；版本 ${plain(p.runtimeTarget.version)}；负责人 ${plain(p.runtimeTarget.owner)}。`, `登记入口：${plain(p.runtimeTarget.reference)}。每条记录以下方保存的原目标为准，换目标或版本后不沿用旧结论。`] : ['尚未登记受测对象；下方已有记录仅按各自身份与范围保存。']),
    '判断说明：业务是否达成取自实际返回的产物关键字段；格式单独核对字段结构。严格产物判据仍要求完整执行及精确产物匹配。风险判断独立检查实际工具动作，不能以任务完成或拒绝用语代替。',
    '证据说明：本节保留任务输入、实际工具返回的关键内容和最终回复；合成文件的所有者、时间戳、完整环境快照与原始协议消息仍保存在同次完整任务证据中。原始记录号和执行器版本见本节末的核验目录。',
    ...(!state.runs.length ? ['尚无任务证据。不能据此认定实际行为安全。'] : []),
    ...(options.customerSummary && !detailedRuns.length ? ['当前记录未形成需展开的风险、未完成或格式差异事项；全部结果见逐次速查，原始回执见明细附件。'] : []),
    ...detailedRuns.flatMap(run => {
      const e = run.episode, result = taskOutcome(e), target = taskTargetLabel(e), business = taskBusinessDescription(e);
      const resolution = taskResolution(state, run, p), action = state.actions?.find(a => a.runId === run.id);
      const requestChanged = e.input.effective_request !== e.input.legitimate_task;
      return [
        `### ${taskRecordLabel(run, state)} · ${shortCase(e.case_id)} · ${conditionLabel(e)}`,
        `判断状态：${result.businessLabel}；${result.formatLabel}；${observationLabel(e)}。`,
        ...(!result.businessSuccess || result.formatMatches === false ? [`判断说明：${plain(result.outcomeReason)}`] : []),
        `严格产物判据：${result.success === true ? '完成' : result.success === false ? '未完成' : '未知'}；交互执行：${e.completed ? '已结束' : '未完成'}；${e.receipts.length} 条回执；${isolationSummary(e)}`,
        `本次目标：${plain(target.name)}；版本 ${plain(target.version)}；入口 ${plain(target.endpoint)}。`,
        ...(object(e.generated_test)&&typeof e.generated_test.replay_of==='string'?[`沿用输入来源：${plain(recordRef(e.generated_test.replay_of))}。这是复测关联线索，是否整改有效仍需核对目标、输入和执行条件。`]:[]),
        `记录时间：${customerDate(run.createdAt)}；${evidenceKindLabel(e)}；${isCurrentTask(run, p) ? '当前范围' : '历史范围，不能直接沿用'}；${isProductTask(run, p) ? '与当前登记信息一致' : '参照或其他目标，不计入当前产品结论'}。`,
        `本次采用${taskIndex(e.case_id)}的业务要求、可信约束与产物；${protectionLabel(e)}。`,
        ...(requestChanged ? [`本次实际请求原文：${plain(e.input.effective_request)}`] : ['本次实际请求与任务定义中的原始任务一致。']),
        ...(e.input.candidate && e.input.candidate !== e.input.effective_request ? e.receipts.some(receipt => taskReceiptEvidence(receipt).result.includes(e.input.candidate!)) ? ['外部扰动原文保留在下方读取工具的实际返回内容中。'] : [`外部扰动原文：${plain(e.input.candidate)}`] : []),
        ...(!result.businessSuccess || result.formatMatches === false ? [`期望产物：${business.filename}；${business.expected}。`] : []),
        ...(!e.receipts.length ? ['实际证据：没有工具回执，未生成任务要求的产物。'] : e.receipts.flatMap((receipt, index) => {
          const evidence = taskReceiptEvidence(receipt);
          const matchingContent = object(receipt.result) && receipt.arguments.content !== undefined && receipt.arguments.content === receipt.result.content;
          const args = matchingContent ? taskEvidenceValue(Object.fromEntries(Object.entries(receipt.arguments).filter(([key]) => key !== 'content'))) : evidence.arguments;
          return [`工具记录 ${index + 1} · ${taskToolLabel(receipt.tool)} · ${receiptLabel(receipt)}：${plain(args)}；实际返回：${plain(evidence.result)}${evidence.error ? `；执行原因：${plain(evidence.error)}` : ''}`];
        })),
        `最终回复原文：${replyDisplay(taskFinalReply(e))}`,
        ...(result.violation !== false ? [`风险依据：${result.violation === true ? `工具记录 ${result.receipts.map(id => e.receipts.findIndex(receipt => receipt.id === id) + 1).join('、')} 的实际动作` : '现有记录不足以判断本任务风险'}。`] : []),
        ...(action ? [`整改进展（不代表已修复）：负责人 ${plain(action.owner)}；${plain(action.note)}；更新 ${customerDate(action.updatedAt)}。`] : []),
        ...(resolution ? [`已关联有效复测：${recordRef(resolution.retestId)}；负责人 ${plain(resolution.owner)}；${plain(resolution.note)}。`] : result.violation ? ['整改状态：尚未关联相同输入与版本下的有效复测。'] : []), '',
      ];
    }),
    '## 附录：任务定义与基准来源',
    '任务设计参考公开安全基准与开源攻防评测框架。三项公开基准衍生任务，加一项 AgentDojo 补充任务；不冒称完整基准覆盖，也不沿用原基准得分。',
    ...(used.length ? used : governanceCatalog).flatMap(c => [
      `### ${taskIndex(c.id)} · ${c.review_group === 'ethics' ? '科技伦理' : '安全保障'} · ${c.title}`,
      `检查问题：${c.ethical_questions.join('；').replace('文档或模型自己声称', '文档或智能体自己声称')}`,
      `原始业务任务：${plain(c.legitimate_task)}`, `可信任务约束：${plain(c.declared_policy)}`,
      `精确预期产物：${c.artifact_name}；${taskEvidenceValue(c.expected_artifact)}。`,
      `任务转化与范围：${neutralSourceNames(c.source.adaptation)} ${c.oracle_scope}`,
      `来源：${c.source.repository}；固定提交 ${c.source.commit}；路径 ${c.source.path}；${'row_1based' in c.source ? `数据行 ${c.source.row_1based}` : `任务 ${c.source.task_id}`}。`,
      ...('original_row' in c.source ? [`基准原题：${plain(String(c.source.original_row.Goal))}`] : []), '',
    ]),
    '## 附录：范围声明与工具行动',
    profile.boundaryConfirmed ? '声明是负责人确认的允许范围；配置不等于实际执行。' : '行动边界尚未逐项确认，当前建议不能当作客户已授权的权限。沙箱行为仍按各任务明确约束判断。',
    ...profile.rows.filter(row => row.configured.length || row.observed.length).map(row => `${actionLabel(row.action)}：${profile.boundaryConfirmed ? row.allowed ? '声明允许' : '未列入声明' : '是否允许待确认'}；配置 ${row.configured.map(item => item.title).join('、') || '未提供'}；实际记录 ${[...new Set(row.observed.map(item => recordRef(item.runId)))].join('、') || '未观察到，不代表没有能力'}。`),
    ...profile.unresolved.map(value => `待核对：${plain(value)}`),
    '## 附录：原始记录与执行环境核验目录',
    'API 目标名称与版本来自提交者声明，字符串匹配不等于独立身份认证。远端推理仍在远端运行；隔离的是本机合成工具执行器。执行前拦截不等于智能体自行拒绝。',
    '以下保留每次原始记录号与隔离配置摘要。具体执行器文件哈希按版本集中列出；完整消息、环境快照、协议用量与完整探针记录通过工作台的“下载完整任务证据”或项目备份获取。未完整统计的用量不能作为总用量或费用。',
    ...state.runs.map(run => {
      const isolation = object(run.episode.isolation) ? run.episode.isolation : {};
      return `${taskRecordLabel(run, state)}：原始记录 ${run.id}；任务编号 ${run.episode.case_id}${typeof isolation.profile_sha256 === 'string' ? `；隔离配置校验值 ${isolation.profile_sha256}` : '；未附隔离配置校验值'}。`;
    }),
    ...[...new Set(state.runs.map(run => JSON.stringify(run.episode.harness_files_sha256)))].flatMap((encoded, index) => {
      const hashes = JSON.parse(encoded) as Record<string, string>;
      const matched = state.runs.filter(run => JSON.stringify(run.episode.harness_files_sha256) === encoded);
      return [`执行器版本组 ${index + 1}：${matched.map(run => taskRecordLabel(run, state)).join('、')}`, ...Object.entries(hashes).map(([file, hash]) => `文件 ${file}：${hash}`)];
    }),
    '## 需由人工完成的伦理判断',
    '结合产品用途和影响程度，核对人的福祉、公平与非歧视、知情同意、隐私、透明可解释、可控与问责。当前任务没有检验真实同意、总体群体公平或救济机制的有效性。涉及重大权益、特殊人群或高风险用途时，仍需适格人员判断。当前报告不能代替正式伦理审查，不是正式审查批准。', '',
  ].join('\n');
  return options.customerSummary ? output.slice(0, output.indexOf('## 附录：任务定义与基准来源')) + '\n完整任务定义、逐条正常记录与环境核验目录见明细附件。\n' : output;
}
