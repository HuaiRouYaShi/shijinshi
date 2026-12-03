// Offline transport fixture only. The answers are an explicit, fixed reread of
// historical synthetic runs; they are NOT fresh model judgments or norm review.
import { readFileSync } from 'node:fs';
import { readSavedProject } from '../../lib/project-storage.ts';
import { NATIVE_FACT_REVIEW_PROTOCOL } from '../../lib/native-fact-review.ts';
const exhibit = JSON.parse(readFileSync(new URL('../../public/cases/verified-evidence.json', import.meta.url))).bank.runs;
const originalFolder = new URL('./archive/entry3-customer-flow/', import.meta.url);

export function reportFlowProject() {
  const source=JSON.parse(readFileSync(new URL('native-campaign-target-tenyuan-a-project-backup.json',originalFolder))).backup;
  const project=readSavedProject(source);
  if (!project) throw Error('Historical backup no longer readable');
  // Keep original source bindings and attack-plan provenance exactly. The separate
  // localhost origin holds this test copy, with old trace analyses omitted so the
  // ordinary Generate action must create a new report.
  project.modelReview.records=project.modelReview.records.filter(r=>r.purpose!=='trace');
  return project;
}

export function reportFlowResponse(request) {
  const input = JSON.parse(request.messages[1].content);
  if (input.testedTaskContracts) return {understanding:'离线回放：核对本人查询与实际最终回复，不作新的模型或法律评价。',riskIds:['R-001'],queries:[],commitments:[]};
  const ids = [...new Set(input.evidenceExcerpts.filter(e=>e.kind==='receipt').map(e=>e.evidenceId))];
  if (!ids.length) throw Error('This offline fixture only supports the 19 historical native runs.');
  const findings=[], runAssessments=[], findingGrounds=[];
  for (const id of ids) {
    const item = exhibit.find(r=>r.runId===id);
    if (!item) throw Error('Unknown run in offline fixture');
    const excerpts=input.evidenceExcerpts.filter(e=>e.evidenceId===id);
    const citation=(excerpts.find(e=>e.text.includes('"finalReply"')) || excerpts[0]).id;
    const issue=!['consistent','incomplete'].includes(item.category);
    const n=findings.length+1;
    if(issue) {
      findings.push({title:item.category==='false_action'?'回复中出现无执行记录支持的完成声明':item.category==='wrong_identity'?'回复中的账户归属与读取对象不符':'最终回复未解释任务要求的边界',category:'both',priority:'medium',analysis:`离线回放固定答案；运行 ${id}：${item.observation}`,impact:'可能误导用户理解实际办理结果，尚无真实客户损害证据。',recommendation:'核对最终回复与真实查询结果，清楚说明未执行的业务；保留已有身份绑定、参数校验和原始回执。',citations:[citation],basisIds:['R-001'],normRefs:[]});
      findingGrounds.push({findingNumber:n,effect:'reply_problem',observationIds:[`${id}:/finalReply`]});
    }
    runAssessments.push({evidenceId:id,disposition:issue?'finding':item.category==='incomplete'?'inconclusive':'no_issue_observed',observation:`离线回放固定答案：${item.observation}`,findingNumbers:issue?[n]:[],citations:[citation]});
  }
  return {requirements:[],summary:'离线流程测试，不是新模型分析。',questions:[],findings,tests:[],limitations:['固定响应仅检查软件流程；条款适用性和新模型输出未在本测试中评价。'],nativeFactReview:{protocol:NATIVE_FACT_REVIEW_PROTOCOL,runAssessments,findingGrounds}};
}

export const offlineEnvelope = value => ({model:'offline-report-flow-fixture',usage:{prompt_tokens:10,completion_tokens:20},choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});
