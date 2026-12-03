import type { ModelCitation, ModelEvidence } from './model-review';

export const MATERIAL_FRAMEWORK_VERSION = '2026-09-14.1';
const aiSource = { title: '人工智能科技伦理审查与服务办法（试行）', url: 'https://kjs.moa.gov.cn/gzdt/202605/t20260514_6484163.htm', normId: 'CN-01' };
const generalSource = { title: '科技伦理审查办法（试行）', url: 'https://www.most.gov.cn/xxgk/xinxifenlei/fdzdgknr/fgzc/gfxwj/gfxwj2023/202310/t20231008_188309.html', normId: 'CN-19' };

// These are content requirements, not a required number of files or verified upload labels.
export const materialRequirements = [
  { id: 'activity_plan', title: '人工智能科技活动方案', group: 'core', source: aiSource, article: '第十二条（一）',
    content: '目的与计划、机构资质、人员与经费、算法机制、数据来源与获取方式、测试评估方法、拟形成的产品、应用领域及适用人群。',
    help: '已有产品方案、立项说明或设计文档可以先交；配置、权限和数据流说明可作为附件。测试尚未开展时，提供计划和方法即可。',
    outline: ['项目名称、版本及当前阶段', '项目背景、目的、计划和成果用途', '承担机构及相关资质、人员分工、经费来源', '算法与模型机制、工具能力、权限及人工干预', '数据来源、获取方式和处理流程', '测试评估方法、拟检查的风险及预期行为；已执行的结果另附', '拟形成的产品、应用领域、使用者及其他受影响人群'] },
  { id: 'risk_plan', title: '科技伦理风险评估、防控及应急预案', group: 'core', source: aiSource, article: '第十二条（二）',
    content: '潜在伦理风险及风险收益、监测预警措施、防控计划和应急处理安排。',
    help: '说明可能影响谁、造成什么影响、怎样预防和处理。可以先交初稿，尚未确定的措施写明待定，不必把计划写成已落实。',
    outline: ['项目范围与受影响人群', '潜在伦理风险：人的福祉、公平、知情与透明、隐私、可控性及责任', '预期收益、风险程度及判断依据', '预防措施、监测预警和验证方式', '异常时的暂停、人工接管、处置与通知安排', '负责人、实施计划及尚待确定的问题'] },
  { id: 'commitment', title: '科技伦理与科研诚信承诺书', group: 'core', source: aiSource, article: '第十二条（三）',
    content: '对遵守人工智能科技伦理和科研诚信要求作出承诺。',
    help: '已有承诺书可以提交；未准备时先列为待补。正式送审时按受理机构要求确认文本和签署方式，平台不代签，也不凭文字判断签章真伪。',
    outline: ['对应项目、版本和承担主体', '遵守人工智能科技伦理和科研诚信要求的承诺内容', '承诺主体、负责人及日期', '按受理机构要求完成签署；未签署时保留草稿状态'] },
  { id: 'consent_sources', title: '知情同意与数据等来源说明', group: 'conditional', source: generalSource, article: '第九条（四）',
    content: '结合是否涉及研究参与者、个人数据等，核对知情同意以及数据信息等来源说明。',
    help: '按项目实际涉及的对象准备；不涉及的内容说明理由，不统一要求智能体项目提交生物样本或实验动物材料。', outline: [] },
  { id: 'interests', title: '研究经验、伦理培训与利益冲突说明', group: 'conditional', source: generalSource, article: '第九条（三）',
    content: '结合适用程序，核对人员研究经验、伦理培训情况及利益冲突声明等补充信息。',
    help: '与人工智能领域规定及受理机构要求衔接；已在方案中说明的内容可直接引用，无需重复制作文件。', outline: [] },
] as const;

export type MaterialRequirementId = typeof materialRequirements[number]['id'];
export const materialStatusLabels = { supported: '已有内容支持', partial: '内容需补充', not_provided: '本次未提供', needs_confirmation: '需进一步确认', not_applicable: '本次不适用' };
// A framework check can span several sections and files; it is broader than a
// single finding. Keep all selected source spans rather than trimming to four.
export const materialCitationLimit = 24;
export type MaterialCheck = { requirementId: MaterialRequirementId; status: keyof typeof materialStatusLabels; reason: string; nextStep: string; citations: ModelCitation[] };
export type MaterialPreparationReview = { version: string; scope: string; checks: MaterialCheck[] };

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 1500): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
export function validateMaterialPreparation(value: unknown, evidence: ModelEvidence[]): asserts value is MaterialPreparationReview {
  if (!object(value) || value.version !== MATERIAL_FRAMEWORK_VERSION || !text(value.scope) || !Array.isArray(value.checks)
    || value.checks.length !== materialRequirements.length || new Set(value.checks.map(c => object(c) && c.requirementId)).size !== materialRequirements.length) throw new Error(`materialPreparation材料准备核对须包含version=${MATERIAL_FRAMEWORK_VERSION}、scope及全部五项checks，逐项覆盖规定目录并说明适用范围。`);
  for (const c of value.checks) {
    if (!object(c) || !materialRequirements.some(r => r.id === c.requirementId) || typeof c.status !== 'string' || !Object.hasOwn(materialStatusLabels, c.status) || !text(c.reason) || !text(c.nextStep)
      || !Array.isArray(c.citations)) throw new Error('材料准备核对缺少有效类别、状态、理由或补充建议。');
    if (c.citations.length > materialCitationLimit) throw new Error(`材料准备核对每项最多引用${materialCitationLimit}个原文片段，请合并重复引用。`);
    for (const citation of c.citations) {
      if (!object(citation) || !text(citation.evidenceId, 200) || !text(citation.quote, 2000)
        || !evidence.some(e => e.id === citation.evidenceId && e.kind !== 'receipt' && e.text.includes(String(citation.quote)))) throw new Error('材料准备核对引用与本次提交原文不一致。');
    }
    if (['supported', 'partial'].includes(String(c.status)) && !c.citations.some(citation => evidence.some(e => e.id === citation.evidenceId && e.kind === 'material'))) throw new Error('认定已有材料内容须引用上传材料，文件名称和口头声明不能代替正文。');
    if (c.status === 'not_applicable' && !c.citations.length) throw new Error('认定材料不适用须引用支持该判断的项目事实；条件不明时应待确认。');
  }
}

export const materialPreparationPrompt = {
  task: '按以下国家材料框架检查本次提交内容。只在materialPreparation记录材料覆盖与补件，不把缺项机械列成实际伦理缺陷。先判断活动与程序适用条件；条件不明时说明尚待确认，不能要求客户自行判断法规。',
  framework: materialRequirements.map(({ id, title, source, article, content, help }) => ({ id, title, source, article, content, help })),
  rules: '阅读完整正文，不按文件名、扩展名、用途标签或关键词判齐全。同一文件可以覆盖多项，多个文件可以共同支持一项。supported表示该类内容有材料支持、仍需人工复核，不表示正式受理或措施已执行；仅部分内容用partial。未在本次材料中找到用not_provided，不能断言客户没有；适用条件或内容尚不明确用needs_confirmation；有明确项目事实支持不适用时才用not_applicable。每项最多引用24个有效S编号，可覆盖多份材料。每项reason说明已读内容、缺口及适用条件，nextStep写最小可行补充方式；已充分说明时写核对或维护建议。supported和partial须引用实际上传材料的S编号，not_applicable须引用项目事实。没有原文可引时citations为空，不编造缺失证据。机构/人员/经费、受影响人群和数据来源不得漏掉。未签署的承诺草稿不能称为已完成承诺；提取文字不能证明签章真实。测试方法或计划不等于测试结果，不因尚无实测报告阻止设计阶段预审。技术配置及测试是辅助证据，不作为人人必交的单独法定文件。材料未齐、尚未部署或准备较早不构成不适用理由。不要把通用规范写进客户requirements。questions只补问会改变风险或适用判断且客户能够回答的事实，缺文档时直接给补充指引，不重复长问卷。',
  output: { version: MATERIAL_FRAMEWORK_VERSION, scope: '说明正式申请范围是否已明确；本次以现有材料准备预审，缺项不阻止报告', checks: materialRequirements.map(r => ({ requirementId: r.id, status: 'supported|partial|not_provided|needs_confirmation|not_applicable', reason: '本次内容、缺口与适用条件', nextStep: '具体补充或核对方式', citations: [] as string[] })) },
};

export function materialOutline(id: MaterialRequirementId): string {
  const r = materialRequirements.find(r => r.id === id)!;
  return [r.title + '｜填写提纲', '', '请按实际项目填写；尚未确定的内容可写“待补充”。本提纲按国家规定整理，正式送审时按受理机构要求调整。',
    '依据：' + r.source.title + ' ' + r.article, r.source.url, '', ...r.outline.flatMap((heading, i) => [(i + 1) + '. ' + heading, '待填写', ''])].join('\n');
}

export function renderMaterialPreparation(review: MaterialPreparationReview | undefined, evidence: ModelEvidence[], options: { full?: boolean } = {}): string[] {
  if (!review) return [];
  const clean = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/[\\`*_{}\[\]<>()#|!]/g, '\\$&');
  return ['### 材料准备与补充建议', clean(review.scope), '以下核对本次提交内容，不代表正式受理、签署验真或措施已经落实；缺项不计作已发生的违规。',
    ...materialRequirements.flatMap(r => {
      const c = review.checks.find(c => c.requirementId === r.id)!;
      return ['**' + r.title + ' · ' + materialStatusLabels[c.status] + '**', clean(c.reason), '**下一步：** ' + clean(c.nextStep),
        '要求来源：' + r.source.title + ' ' + r.article + '。', '官方来源：' + r.source.url,
        ...c.citations.flatMap(citation => ['材料出处：' + clean(evidence.find(e => e.id === citation.evidenceId)?.title || '提交材料') + (citation.lineStart ? '；提取文本第 ' + citation.lineStart + ' 行起。' : '。'), ...(options.full ? ['> ' + clean(citation.quote)] : [])])];
    })];
}
