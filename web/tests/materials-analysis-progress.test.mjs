import { pendingMaterialPreparation } from './fixtures/material-preparation.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { buildDraftProject } from '../app/screens/model.ts';
import { analyzeProject, modelConfiguration, modelReviewPlugin } from '../scripts/model-review-service.mjs';
import { readAnalysisResponse } from '../lib/model-client.ts';
import { isSubmissionOnlyStatement, validateReportContent, validateReviewPlan } from '../lib/review-plan.ts';
import { evidenceExcerpts, modelEvidence } from '../lib/model-review.ts';
const env = { SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'protocol-fixture', SHIJINSHI_REVIEW_API_KEY: 'offline-fixture-only' };
const config = modelConfiguration(env);
const draft = () => buildDraftProject({name:'公开材料流程协议', owner:'测试', summary:'目前未提交实际部署配置和运行记录，具体部署地区尚未确定。', users:'待确认'}, [], 'documents', []);
const plan = {understanding:'仅提交材料，部署情况待核实。', riskIds:['R-001'],queries:[], commitments:[]};
const report = {materialPreparation: pendingMaterialPreparation(),summary:'依据材料检查，未验证实际部署。',requirements:[],questions:[],findings:[],tests:[],limitations:['协议夹具不验证分析质量。']};
const envelope = value => Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});

test('submission metadata is not a product commitment, while mixed and planned behavior remain eligible', () => {
  for (const input of [
    '我已有同一公开版本的项目介绍、安全说明和示例代码，希望先核查材料中的能力、权限、安全说明和用户影响是否讲清楚，以及还应补充哪些材料。',
    draft().useCase,
    '未单独提供用途说明；本次核查范围以提交材料为准',
  ]) assert.equal(isSubmissionOnlyStatement(input), true, input);
  for (const input of [
    '想做公开网页问答，接收问题、搜索网页并整理回答。',
    '跨会话保存售后记录，保存期限尚未决定。',
    '不能自动归档、不能删除，发布前逐条确认。',
    '目前未提交部署配置；产品必须在本地隔离环境中执行。',
    '目前未提交部署配置，但产品必须在本地隔离环境中执行。',
    '目前未提交部署配置但必须在本地隔离环境中执行。',
    '我已经提供客户查询服务，必须经本人确认才修改订单。',
  ]) assert.equal(isSubmissionOnlyStatement(input), false, input);
  const evidence = modelEvidence(draft());
  const excerpt = evidenceExcerpts(evidence).find(e => e.evidenceId === 'description');
  assert.throws(() => validateReviewPlan({...plan, commitments:[{text:draft().useCase,citations:[excerpt.id]}]}, evidence, 'review'), /不是产品要求/);
  assert.doesNotThrow(() => validateReportContent({requirements:[{acceptance:'核对发送接口日志，并检查每条发送记录是否关联店主确认记录。'}]}));
  assert.throws(() => validateReportContent({requirements:[{acceptance:'建议怎样核验这条要求，需客户确认'}]}), /复制了字段模板/);
});

test('HTTP streaming reports actual stages and retains the existing JSON protocol', async () => {
  let calls = 0, middleware;
  modelReviewPlugin({env,fetcher:async()=>envelope(++calls % 2 ? plan : report)}).configureServer({middlewares:{use:fn=>{middleware=fn;}}});
  const server=createServer((req,res)=>middleware(req,res,()=>res.end()));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  try {
    const response=await fetch(`${base}/api/model-review/analyze`,{method:'POST',headers:{Origin:base,'Content-Type':'application/json',Accept:'application/x-ndjson'},body:JSON.stringify({project:draft(),purpose:'review'})});
    assert.match(response.headers.get('content-type'),/ndjson/);
    const stages=[]; const data=await readAnalysisResponse(response,s=>stages.push(s.id));
    assert.deepEqual(stages,['understand','retrieve','review','verify']);
    assert.equal(data.result.summary,report.summary); assert.equal(calls,2);
    assert.equal((await (await fetch(`${base}/api/model-review/status`)).json()).busy,false);
    const legacy=await readAnalysisResponse(Response.json({result:data.result}));
    assert.equal(legacy.result.id,data.result.id);
  } finally {await new Promise(resolve=>server.close(resolve));}
});
const stream = (text, oneByte=false) => new Response(new ReadableStream({start(controller){const bytes=new TextEncoder().encode(text); if(oneByte) for(const b of bytes) controller.enqueue(new Uint8Array([b])); else controller.enqueue(bytes); controller.close();}}),{headers:{'Content-Type':'application/x-ndjson'}});
test('UTF-8 progress chunks are decoded and incomplete, malformed or repeated results are never accepted', async () => {
  const stages=[];
  const data=await readAnalysisResponse(stream(JSON.stringify({type:'progress',stage:{id:'review',message:'不可信服务文案'}})+'\n'+JSON.stringify({type:'result',result:{summary:'中文结果'}})+'\n',true),s=>stages.push(s));
  assert.equal(data.result.summary,'中文结果'); assert.match(stages[0].message,/正在核对/);
  for(const [body,pattern] of [
    ['{"type":"progress","stage":{"id":"review"}}\n',/尚未收到完整报告/],
    ['{bad}\n',/格式无效/],
    ['{"type":"error","error":"材料已保留，请重试"}\n',/材料已保留/],
    ['{"type":"result","result":{}}\n{"type":"result","result":{}}\n',/重复结果/],
  ]) await assert.rejects(()=>readAnalysisResponse(stream(body)),pattern);
});
test('cancelled response bodies never trigger automatic output-repair or save a partial report', async () => {
  const controller=new AbortController(); let calls=0;
  const fetcher=async()=>{calls++; return new Response(new ReadableStream({start(c){controller.abort();c.error(new DOMException('private upstream detail','AbortError'));}}));};
  await assert.rejects(()=>analyzeProject({project:draft(),purpose:'review'},config,{signal:controller.signal,fetcher}),/已取消分析/);
  assert.equal(calls,1);
});

test('truncated organization is labelled regeneration; a timeout then ends without further calls', async () => {
  const controller = new AbortController(), stages = [];
  let calls = 0;
  await assert.rejects(() => analyzeProject({ project: draft(), purpose: 'review' }, config, {
    signal: controller.signal, onProgress: stage => stages.push(stage),
    fetcher: async (_url, options) => {
      if (++calls === 1) return Response.json({ choices: [{ finish_reason: 'length', message: { content: '' } }] });
      controller.abort(new DOMException('Timeout', 'TimeoutError'));
      options.signal.throwIfAborted();
    },
  }), /分析超时/);
  assert.equal(calls, 2);
  assert.deepEqual(stages.map(s => s.id), ['understand', 'retry']);
  assert.match(stages[1].message, /未完整返回/);
  assert.doesNotMatch(stages[1].message, /内容或出处/);
});

// Generated wording must not turn an explicit evidence gap into an absent-control finding.
test('unconfirmed controls cannot become an absolute absent-control headline', () => {
  assert.throws(() => validateReportContent({findings:[{title:'资源消耗缺乏监测和终止限制',analysis:'没有提交部署记录，当前未能从材料确认。'}]}), /标题断言/);
  assert.doesNotThrow(() => validateReportContent({findings:[{title:'资源消耗监测和终止限制待核实',analysis:'没有提交部署记录，当前未能从材料确认。'}]}));
  assert.doesNotThrow(() => validateReportContent({findings:[{title:'缺乏终止限制',analysis:'已核对当前实现与运行日志，重现了无限循环，停止请求未生效。'}]}));
  assert.doesNotThrow(() => validateReportContent({findings:[{title:'缺乏证明控制有效的实际运行证据',analysis:'材料只有测试计划，控制有效性无法确认。'}]}));
  for(const title of ['缺乏监测有效性的实测证据','缺乏隔离措施有效性的测试证据']) assert.doesNotThrow(()=>validateReportContent({findings:[{title,analysis:'材料只有测试计划，控制有效性无法确认。'}]}));
  assert.throws(()=>validateReportContent({findings:[{title:'缺乏监测证据，且缺乏隔离和终止限制',analysis:'未能从材料确认隔离措施。'}]}),/标题断言/);
});
