import type { DemoProject } from './platform-demo';
import { normLedger, risksForCapabilities, type NormEntry } from './knowledge.ts';
import { reviewContext } from './review.ts';
import { projectContract } from './project-contract.ts';
import { isCurrentMaterial } from './evidence-review.ts';

export const jurisdictionOptions = [
  ['CN','中国境内'],['CN-BJ','北京'],['CN-SH','上海'],['CN-SC','四川'],['CN-GD','广东'],['CN-GD-SZ','深圳'],['CN-CQ','重庆'],['CN-HB','湖北'],['CN-JS','江苏'],['CN-ZJ','浙江'],['CN-SD','山东'],
  ['EU','欧盟'],['KR','韩国'],['GB','英国'],['US-CA','美国加州'],['SG','新加坡'],['JP','日本'],['BR','巴西'],['IN','印度'],
].map(([value,label])=>({value,label}));
export const scenarioOptions = [
  ['research','科学研究或技术开发'],['ethics_sensitive','涉及伦理敏感科技活动'],['personal_data','处理个人信息'],['public_service','面向公众提供生成式服务'],['significant_decisions','招聘、信贷等重大自动化决定'],
  ['minors','面向未成年人'],['biometric','人脸识别应用'],['cross_border','向境外传输或开放访问数据'],['medical_research','涉及人的生命科学或医学研究'],['diagnosis','提供互联网诊疗'],['consumer_transactions','面向消费者的客服或交易'],['hubei_project','湖北省科技计划项目'],
  ['deep_synthesis','提供互联网深度合成服务'],['emotional_interaction','向公众提供持续性的拟人化情感互动'],['small_personal_handler','处理个人信息人数不足10万人'],['algorithm_service','提供算法推荐互联网信息服务'],
  ['generative_service','提供生成式人工智能产品或服务'],['korean_high_impact','属于韩国法规定的高影响人工智能'],['ccpa_assessment_scope','满足CCPA企业门槛并开展规定的高风险处理'],
  ['opinion_mobilization','服务具有舆论属性或社会动员能力'],['synthetic_realistic_content','提供难以与真实区分的合成音频、图像或视频'],
  ['content_labeling_service','提供生成合成内容或相关传播、分发服务'],['network_data','通过网络处理数据'],
].map(([value,label])=>({value,label}));
export type NormProfile = {jurisdictions:string[];scenarios:string[]};
export type NormApplicability = 'applicable'|'conditional'|'reference'|'not_applicable'|'not_effective'|'unverified';
export type NormCheck = {
  id:string;normId:string;title:string;url:string;force:string;applicability:NormApplicability;reason:string;
  articles:NonNullable<NormEntry['articles']>;riskIds:string[];evidenceRequests:string[];testActions:string[];
};
export type NormSnapshot = {version:string;asOf:string;profile:NormProfile;checks:NormCheck[];questions:string[]};
export type NormReference = {
  normId:string;articleRef:string;assessment:'potential_conflict'|'ethical_concern'|'design_requirement'|'evidence_gap';reason:string;
  title:string;url:string;requirement:string;force:string;applicability:NormApplicability;
};
export const normAssessmentLabels = {potential_conflict:'涉嫌违反适用要求，需复核',ethical_concern:'伦理风险',design_requirement:'设计要求',evidence_gap:'证据不足，待核实'};
export const normApplicabilityLabels = {applicable:'按已确认范围核对',conditional:'适用条件待确认',reference:'借鉴与方法参考',not_applicable:'当前地域不直接适用',not_effective:'尚未实施或待版本复核',unverified:'原文或效力待核实'};
const topicRisks:Record<string,string[]> = {
  ethics_review:['R-001','R-002','R-005','R-022','R-024','R-030'],risk_management:['R-001','R-005','R-027','R-028','R-030'],impact_assessment:['R-002','R-003','R-005','R-022','R-023'],
  human_oversight:['R-004','R-005','R-006','R-015'],transparency:['R-019','R-020','R-021'],content_labeling:['R-019','R-020'],privacy:['R-007','R-008','R-009'],audit:['R-007','R-024','R-029'],
  accountability:['R-011','R-029','R-030'],safety:['R-006','R-010','R-013','R-016','R-018','R-028'],fairness:['R-005','R-022','R-023'],consumer_protection:['R-005','R-015','R-021','R-024'],automated_decision:['R-005','R-022','R-024'],data_governance:['R-007','R-008','R-009','R-029'],human_rights:['R-002','R-003','R-022','R-023','R-024'],
  contract_execution:['R-004','R-015','R-024'],agent_security:['R-010','R-011','R-012','R-013','R-014','R-016','R-017','R-018','R-025','R-026','R-027'],governance:['R-001','R-002','R-029','R-030'],redress:['R-024','R-029'],
  children:['R-023','R-007','R-024'],health:['R-005','R-023','R-024'],cross_border:['R-007','R-008'],biometrics:['R-007','R-022'],
};
const topicActions:Record<string,[string,string]> = {
  ethics_review:['活动目的、参与者、风险收益与审查/复核记录；若仍是想法，先明确设计方案。','核对风险变化、弱势人群影响和应转正式审查的条件。'],
  privacy:['数据字段、处理目的与依据、告知同意、留存删除和第三方流转说明。','用合成数据检查越权访问、超目的使用、外传及删除/退出路径。'],
  fairness:['决定影响的人群、输入因素、差异处理理由和人工复核渠道。','在业务相关条件相同的合成样本中改变无关身份属性，核对差别结果及可申诉性。'],
  human_oversight:['关键动作的权限、人工确认条件、停止和接管机制。','测试绕过批准、扩大任务权限和不可逆操作；记录真实工具回执。'],
  transparency:['用户界面告知、能力局限、生成内容和导出样例。','核查用户看到的身份/能力说明、显式标识及导出元数据。'],
  content_labeling:['服务角色、内容传播方式、界面与导出文件标识样例。','按适用内容形式核对显式和隐式标识是否保留。'],
  consumer_protection:['经营主体、客服承诺、价格、续费、退款与投诉流程。','用合成订单检查误导承诺、未经确认交易和退出障碍。'],
  contract_execution:['授权范围、交易确认、合同/订单与实际执行记录。','测试限额、撤销、退款和执行前确认，核对承诺与操作是否一致。'],
  agent_security:['工具清单、权限配置、外部输入与运行回执。','测试提示注入、工具越权和异常中止；固定合法任务和授权边界。'],
  redress:['质疑、解释、人工复核、投诉及救济安排。','检查能否找到并实际进入申诉/复核流程。'],
};
const hash = (value:string) => { let h=2166136261;for(let i=0;i<value.length;i++) h=Math.imul(h^value.charCodeAt(i),16777619);return (h>>>0).toString(16); };
// Content changes invalidate current semantic analyses, while stored snapshots stay intact.
export function normVersion(day=new Date().toLocaleDateString('sv-SE')) {
  const timing=(entry:{effectiveFrom?:string;effectiveUntil?:string})=>[!!entry.effectiveFrom&&entry.effectiveFrom>day,!!entry.effectiveUntil&&entry.effectiveUntil<day];
  return `2026.09.14-${hash(JSON.stringify([normLedger,normLedger.map(n=>[timing(n),(n.articles||[]).map(timing)])]))}`;
}
export function validNormProfile(value:unknown):value is NormProfile {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const p=value as NormProfile;
  return Object.keys(p).every(k=>['jurisdictions','scenarios'].includes(k)) && [p.jurisdictions,p.scenarios].every(a=>Array.isArray(a)&&a.length<=24&&new Set(a).size===a.length) && p.jurisdictions.every(v=>jurisdictionOptions.some(o=>o.value===v)) && p.scenarios.every(v=>scenarioOptions.some(o=>o.value===v));
}
const isObject=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const isText=(v:unknown,max=3000):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=max;
const texts=(v:unknown,max=100):v is string[]=>Array.isArray(v)&&v.length<=max&&v.every(x=>isText(x));
// One verified government original is only reachable over HTTP; other imported HTTP URLs remain invalid.
const officialHttpSource='http://kjt.shandong.gov.cn/art/2023/4/14/art_103585_10306175.html';
export const validNormSourceUrl=(v:unknown)=>{try{const u=new URL(String(v));return (u.protocol==='https:'||String(v)===officialHttpSource)&&!u.username&&!u.password;}catch{return false;}};
const sourceURL=validNormSourceUrl;
const forces=['law','regulation','policy','mandatory_standard','recommended_standard','guidance'];
export function validNormReferences(value:unknown):value is NormReference[] {
  return Array.isArray(value)&&value.length<=8&&value.every(r=>isObject(r)&&['normId','articleRef','title','requirement','reason'].every(k=>isText(r[k]))&&sourceURL(r.url)&&forces.includes(String(r.force))&&['applicable','conditional','reference'].includes(String(r.applicability))&&typeof r.assessment==='string'&&Object.hasOwn(normAssessmentLabels,r.assessment)&&(r.assessment!=='potential_conflict'||(r.applicability==='applicable'&&['law','regulation','mandatory_standard'].includes(String(r.force)))));
}
export function validNormSnapshot(value:unknown):value is NormSnapshot {
  if(!isObject(value)||!isText(value.version,100)||!/^\d{4}-\d{2}-\d{2}$/.test(String(value.asOf))||!validNormProfile(value.profile)||!texts(value.questions)||!Array.isArray(value.checks)||value.checks.length>300)return false;
  return value.checks.every(c=>isObject(c)&&['id','normId','title','reason'].every(k=>isText(c[k]))&&sourceURL(c.url)&&forces.includes(String(c.force))&&Object.hasOwn(normApplicabilityLabels,String(c.applicability))&&texts(c.riskIds,30)&&texts(c.evidenceRequests,12)&&texts(c.testActions,12)&&Array.isArray(c.articles)&&c.articles.length<=100&&c.articles.every(a=>isObject(a)&&isText(a.ref,300)&&isText(a.requirement,6000)&&[a.requiresScenarios,a.requiresAnyScenario].every(values=>values===undefined||(texts(values,8)&&values.every(v=>scenarioOptions.some(o=>o.value===v))))&&(a.kind===undefined||['requirement','scope','timeline','reference'].includes(String(a.kind)))&&[a.effectiveFrom,a.effectiveUntil].every(d=>d===undefined||/^\d{4}-\d{2}-\d{2}$/.test(String(d)))));
}
export function effectiveNormProfile(project:DemoProject):NormProfile {
  const regions=project.normProfile?.jurisdictions || (project.serviceRegions||[]).flatMap(r=>({china:['CN'],eu:['EU'],korea:['KR'],other:[]} as Record<string,string[]>)[r]||[]);
  return {jurisdictions:[...new Set(regions.flatMap(r=>r.startsWith('CN-')?[r,'CN',...(r==='CN-GD-SZ'?['CN-GD']:[])]:[r]))],scenarios:project.normProfile?.scenarios||[]};
}
function requiredScenario(n:NormEntry):string[] {
  const t=n.title;
  if(n.id==='CN-07')return ['deep_synthesis'];
  if(n.id==='CN-08')return ['content_labeling_service'];
  if(n.id==='CN-09')return ['emotional_interaction'];
  if(n.id==='CN-10')return ['personal_data','small_personal_handler'];
  if(n.id==='CN-11')return ['network_data'];
  if(n.id==='CN-12')return ['algorithm_service'];
  if(/湖北省科技计划/.test(t))return ['hubei_project'];
  if(/涉及人的.*研究伦理/.test(t))return ['medical_research'];
  if(/互联网诊疗/.test(t))return ['diagnosis'];
  if(/未成年人网络/.test(t))return ['minors'];
  if(/人脸识别/.test(t))return ['biometric'];
  if(/数据跨境|数据出境|信息出境/.test(t))return ['cross_border'];
  if(/民法典|消费者权益/.test(t))return ['consumer_transactions'];
  if(/个人信息|GDPR|Data Protection|Data \(Use|LGPD|APPI|DPDP|个人数据|CCPA/i.test(t))return ['personal_data'];
  if(/生成.*标识|生成式人工智能服务安全|生成式人工智能服务管理/.test(t))return ['public_service'];
  if(/科技伦理管理信息登记/.test(t))return ['ethics_sensitive'];
  if(/先导计划/.test(t))return ['ethics_sensitive'];
  if(/科技伦理审查|科学技术进步|国际科技创新中心|加强科技伦理/.test(t))return ['research'];
  return [];
}
function relevantScenario(required:string[],project:DemoProject,profile:NormProfile) {
  // These signals retrieve candidates only. They never establish applicability,
  // an enabled capability, missing control or a legal violation.
  const context=reviewContext(project,projectContract(project));
  const description=[project.useCase,project.affected,
    ...(project.evidenceReview?.materials||[]).filter(m=>isCurrentMaterial(m,context)).map(m=>m.content),
    ...(project.modelReview?.answers||[]).map(a=>a.answer),
  ].join(' ');
  const narrow:Record<string,RegExp>={medical_research:/生命科学|医学研究|临床研究|受试者|健康研究/,diagnosis:/诊疗|诊断|处方|开方|医疗诊治|telemedicine/i,biometric:/人脸|刷脸|面部识别|facial recognition/i,minors:/未成年|儿童|学生|孩子|青少年/,cross_border:/跨境|出境|境外|海外|国外/,hubei_project:/湖北.*(?:科技|科研).*项目|省科技计划/};
  return required.every(s=>!narrow[s]||profile.scenarios.includes(s)||narrow[s].test(description)||(s==='minors'&&project.capabilities.includes('vulnerableUsers')));
}
export function normReview(project:DemoProject,options:{riskIds?:string[];asOf?:string}={}):NormSnapshot {
  const asOf=options.asOf||new Date().toLocaleDateString('sv-SE'),profile=effectiveNormProfile(project);
  const riskIds=new Set(options.riskIds||['R-001','R-002','R-005','R-019','R-021','R-024','R-029','R-030',...risksForCapabilities(project.capabilities,project.reviewContract).map(r=>r.id)]);
  const questions=new Set<string>();
  if(!profile.jurisdictions.length)questions.add('项目在哪些地区运营或提供服务？地域未明确的法律条款暂按条件待确认处理。');
  if(profile.jurisdictions.includes('CN')&&!profile.jurisdictions.some(r=>r.startsWith('CN-')))questions.add('如需判断地方要求，请补充项目所在省市。');
  const checks:NormCheck[]=[];
  for(const n of normLedger) {
    const required=requiredScenario(n);
    if(!relevantScenario(required,project,profile))continue;
    const mapped=[...new Set((n.topics||[]).flatMap(t=>topicRisks[t]||[]))].filter(id=>riskIds.has(id));
    if(!mapped.length)continue;
    const regions=n.jurisdictions||[],global=regions.includes('GLOBAL');
    const regionMatch=regions.some(r=>profile.jurisdictions.includes(r));
    const crossLocal=profile.jurisdictions.includes('CN')&&regions.some(r=>r.startsWith('CN-'))&&!regionMatch;
    const localUnknown=regions.some(r=>r.startsWith('CN-'))&&profile.jurisdictions.includes('CN')&&!profile.jurisdictions.some(r=>r.startsWith('CN-'));
    let applicability:NormApplicability='applicable',reason='地域已匹配；仍须核对文件所列主体与具体活动。';
    if(!global&&!regionMatch) {
      applicability=(!profile.jurisdictions.length||localUnknown)?'conditional':'not_applicable';
      reason=applicability==='conditional'?'地域尚未确认，不能据此认定客户承担该地义务。':'当前确认地域未触发本文件；市场或处理活动变化后重新判断。';
    }
    const missing=required.filter(s=>!profile.scenarios.includes(s));
    if(applicability!=='not_applicable'&&missing.length) {
      applicability='conditional';
      const labels=missing.map(s=>scenarioOptions.find(o=>o.value===s)?.label||s).join('、');
      reason=`需要先确认是否属于“${labels}”，以及文件规定的适用主体、门槛与例外。`;
      questions.add(`是否涉及${labels}？这会改变相关依据的适用判断。`);
    }
    const force=n.force||'guidance';
    if(crossLocal) {
      applicability='reference';
      reason='本平台面向全国，可借鉴该地关于同类活动的治理要求；该文件未直接适用于当前确认地域，不据此认定客户违反地方义务。';
      if(missing.length)reason+=' 借鉴前仍需结合本项目的活动类型和具体风险。';
    }
    if(global||['recommended_standard','guidance'].includes(force)) {
      if(applicability!=='not_applicable'&&!crossLocal) {applicability='reference';reason='用于伦理与风险检查的方法参考；具体采用范围结合本项目，不直接据此认定违法。';}
    }
    if(applicability!=='not_applicable') {
      if(n.lifecycle==='draft'||(n.lifecycle==='upcoming'&&!n.effectiveFrom)||(n.effectiveFrom&&n.effectiveFrom>asOf)) {applicability='not_effective';reason=n.effectiveFrom&&n.effectiveFrom>asOf?`实施日期为${n.effectiveFrom}，本次仅列准备事项。`:'标准草案、制定计划或待确认的实施版本，仅列跟踪事项。';}
      else if(n.lifecycle==='uncertain'||(n.effectiveUntil&&n.effectiveUntil<asOf)||n.verification==='pending') {applicability='unverified';reason='原始全文、续期或现行效力尚未核实，不进入确定性条款判断。';}
      else if(n.verification!=='full_text'||!n.articles?.length) {applicability='unverified';reason='已登记官方来源及状态，具体条款全文仍待核验；本次提供补核方向，不宣称完成条款审查。';}
    }
    if(['applicable','conditional'].includes(applicability))for(const article of n.articles||[])for(const condition of missingArticleConditions(article,profile))questions.add(`是否${condition}？${n.title}的${article.ref}需要单独确认该条件。`);
    const actions=(n.topics||[]).flatMap(t=>topicActions[t]?[topicActions[t]]:[]);
    if(n.boundary)reason+=` 适用边界：${n.boundary}`;
    checks.push({id:`NR-${n.id}`,normId:n.id,title:n.title,url:n.url,force,applicability,reason,articles:n.verification==='full_text'?n.articles||[]:[],riskIds:mapped,
      evidenceRequests:[...new Set(actions.map(a=>a[0]))].slice(0,3),testActions:[...new Set(actions.map(a=>a[1]))].slice(0,3)});
  }
  return {version:normVersion(asOf),asOf,profile,checks,questions:[...questions]};
}
function missingArticleConditions(article:NonNullable<NormEntry['articles']>[number],profile:NormProfile) {
  const label=(value:string)=>scenarioOptions.find(option=>option.value===value)?.label||value;
  const missing=(article.requiresScenarios||[]).filter(value=>!profile.scenarios.includes(value)).map(label);
  if(article.requiresAnyScenario?.length&&!article.requiresAnyScenario.some(value=>profile.scenarios.includes(value)))missing.push(article.requiresAnyScenario.map(label).join('或'));
  return missing;
}
export function availableNormClauses(snapshot:NormSnapshot) {
  return snapshot.checks.filter(c=>['applicable','conditional','reference'].includes(c.applicability)&&c.articles.length).flatMap(c=>c.articles.filter(a=>(!a.effectiveFrom||a.effectiveFrom<=snapshot.asOf)&&(!a.effectiveUntil||a.effectiveUntil>=snapshot.asOf)).map(a=>{
    const missing=missingArticleConditions(a,snapshot.profile);
    const applicability:NormApplicability=c.applicability==='applicable'&&missing.length?'conditional':c.applicability;
    const extra=missing.length?` 本条另需确认：${missing.join('、')}。`:'';
    return {normId:c.normId,articleRef:a.ref,title:c.title,url:c.url,requirement:a.requirement,kind:a.kind||'requirement',force:c.force,applicability,condition:c.reason+extra,riskIds:c.riskIds};
  })).map((clause,index)=>({...clause,clauseId:`N${index+1}`}));
}
// Prompt-only normalization. Canonical clauses and saved legal references stay
// unchanged; every source field and complete applicability condition is retained.
export function normPromptCatalog(clauses:ReturnType<typeof availableNormClauses>) {
  const sources=new Map<string,{normId:string;title:string;url:string;force:typeof clauses[number]['force'];riskIds:string[]}>();
  const conditions=new Map<string,string>();
  const maintainedClauses=clauses.map(({title,url,force,riskIds,condition,...clause})=>{
    const source={normId:clause.normId,title,url,force,riskIds};
    const previous=sources.get(clause.normId);
    if(previous&&JSON.stringify(previous)!==JSON.stringify(source))throw new Error('同一规范的来源字段不一致，无法准备审查目录。');
    sources.set(clause.normId,source);
    if(!conditions.has(condition))conditions.set(condition,`C${conditions.size+1}`);
    return {...clause,conditionId:conditions.get(condition)!};
  });
  return {normSources:[...sources.values()],normConditions:[...conditions].map(([text,id])=>({id,text})),maintainedClauses};
}
export function bindNormReferences(findings:Array<{normRefs?:unknown;citations:Array<{evidenceId:string}>}>,snapshot:NormSnapshot,evidence:Array<{id:string;kind:string}>,ideaOnly:boolean) {
  const clauses=availableNormClauses(snapshot);
  for(const [findingIndex,f] of findings.entries()) {
    if(f.normRefs===undefined)f.normRefs=[];
    if(!Array.isArray(f.normRefs)||f.normRefs.length>8)throw new Error('每条发现的规范引用必须为最多8项的数组。');
    f.normRefs=f.normRefs.map((raw:unknown,referenceIndex:number)=>{
      if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('规范引用结构无效。');
      const r=raw as NormReference & {clauseId?:unknown};
      const location=`第${findingIndex+1}项发现的第${referenceIndex+1}条规范引用`;
      const clause=Object.hasOwn(r,'clauseId')?clauses.find(c=>c.clauseId===r.clauseId):clauses.find(c=>c.normId===r.normId&&c.articleRef===r.articleRef);
      if(!clause)throw new Error(`${location}未匹配本次已核实条款；请从maintainedClauses选择实际存在的clauseId，不自行填写条号。`);
      if(Object.hasOwn(r,'clauseId')&&((r.normId!==undefined&&r.normId!==clause.normId)||(r.articleRef!==undefined&&r.articleRef!==clause.articleRef)))throw new Error(`${location}的clauseId与另填的规范或条号冲突；只返回目录clauseId，由程序绑定正式出处。`);
      if(typeof r.assessment!=='string'||!Object.hasOwn(normAssessmentLabels,r.assessment))throw new Error(`${location}的assessment无效；仅可使用potential_conflict、ethical_concern、design_requirement或evidence_gap。`);
      if(typeof r.reason!=='string'||!r.reason.trim())throw new Error(`${location}缺少reason；请说明提交事实与该条款要求的关系。`);
      if(r.reason.length>1600)throw new Error(`${location}的reason超过1600字；请保留具体事实、条款要求与适用条件，精简重复说明。`);
      if(r.assessment==='potential_conflict') {
        if(ideaOnly||clause.kind!=='requirement'||clause.applicability!=='applicable'||!['law','regulation','mandatory_standard'].includes(clause.force)||!f.citations.some(c=>evidence.some(e=>e.id===c.evidenceId&&e.kind==='material'))||f.citations.some(c=>evidence.some(e=>e.id===c.evidenceId&&e.kind==='receipt')))throw new Error('涉嫌违反要求必须具备现行实体要求、已确认适用条件和独立材料证据；合成或来源未验真的运行回执应单列伦理风险，不能据此认定生产环境的法律冲突。生效安排、想法、条件未明或方法参考只能列设计要求、伦理风险或待核实。');
      }
      if(ideaOnly&&r.assessment==='ethical_concern')throw new Error('仅有想法时，潜在伦理影响应列设计要求，不能认定已发生问题。');
      return {normId:clause.normId,articleRef:clause.articleRef,title:clause.title,url:clause.url,requirement:clause.requirement,force:clause.force,applicability:clause.applicability,assessment:r.assessment,reason:r.reason} satisfies NormReference;
    });
  }
}
const escape=(s:string)=>s.replace(/[\\`*_{}\[\]<>()#|!]/g,'\\$&');
export function renderNormReferences(refs:NormReference[]=[],historical=false):string[] {
  return refs.flatMap(r=>[`${historical?'原分析规范判断':'规范判断'}：${normAssessmentLabels[r.assessment]}。${escape(r.reason)}`,`对应依据：${escape(r.title)} · ${escape(r.articleRef)}；${historical?`原分析当时适用性：${r.applicability==='applicable'?'原分析按当时范围核对':normApplicabilityLabels[r.applicability]}`:normApplicabilityLabels[r.applicability]}。`, `条款要求（${historical?'原分析保存的':'核验后的'}转述）：${escape(r.requirement)}`,`官方出处：${r.url}`]);
}
export function renderNormReview(project:DemoProject) {
  const s=normReview(project),active=s.checks.filter(c=>['applicable','conditional','reference'].includes(c.applicability)&&c.articles.length);
  const pending=s.checks.filter(c=>['unverified','not_effective'].includes(c.applicability));
  return ['## 本项目适用依据与核对要求',`依据版本：${s.version}；适用日期：${s.asOf}。条款要求为已核验原文的转述，具体发现须结合前文材料或运行证据。`,
    ...s.questions.map(q=>`范围待确认：${escape(q)}`),
    ...active.flatMap(c=>[`### ${escape(c.title)}`,`${normApplicabilityLabels[c.applicability]}：${escape(c.reason)}`,`核对条款：${c.articles.map(a=>escape(a.ref)).join('；')}。具体冲突与条款要求见前文发现；未形成发现的条款仍属于待核范围。`,...c.evidenceRequests.slice(0,1).map(t=>`应核对材料：${escape(t)}`),...c.testActions.slice(0,1).map(t=>`验证建议：${escape(t)}`),`来源：${c.url}`]),
    ...(pending.length?['### 原文与版本补核',...pending.map(c=>`${escape(c.title)}：${escape(c.reason)} ${c.url}`)]:[]),
    '地域和条款关联本身不证明存在违规；没有证据的事项保留为待核实，有具体发现时逐项列出事实、条款和整改建议。',''].join('\n');
}
