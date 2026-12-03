import test from 'node:test';import assert from 'node:assert/strict';
import {readableEvidence,customerWording,customerDate} from '../lib/customer-language.ts';
import {renderReviewMarkdown} from '../lib/review-report.ts';
import {buildDraftProject} from '../app/screens/model.ts';
import {saveRequirement} from '../lib/check-workflow.ts';

test('structured customer statements use Chinese labels without changing the source',()=>{
 const quote=JSON.stringify({name:'客户甲',useCase:'原文含 API、模型发现和 <script> 标签',capabilities:['personalData','longMemory'],regions:['china'],submissionMode:'guided',confirmedRequirements:[]});
 const result=readableEvidence(quote);assert.equal(result.structured,true);
 assert.ok(result.lines.includes('产品用途：原文含 API、模型发现和 <script> 标签'));assert.ok(result.lines.includes('涉及的能力：个人信息'));
 assert.ok(result.lines.includes('服务地区：中国境内'));assert.ok(result.lines.includes('已确认要求：空列表'));
 assert.equal(JSON.parse(quote).capabilities[0],'personalData');
});
test('plain and incomplete evidence is preserved, never reconstructed as a false quote',()=>{
 for(const quote of ['[原 PDF 第 1 页]\n客户原文：模型发现 API 的问题。','{"name":"字段被截断', '人工确认。\n第二行保持原样。'])assert.deepEqual(readableEvidence(quote),{structured:false,lines:[quote]});
});
test('report prioritizes actions, retains exact original prose and no empty review appendix',()=>{
 let p=buildDraftProject({name:'报告验证',owner:'虚构负责人',summary:'只汇总公开文本',users:'虚构对象'},[], 'guided',['china']);
 p=saveRequirement(p,{text:'保留原文',acceptance:'核对原始材料',owner:'核对人',status:'confirmed',basisIds:['R-001'],taskLinks:[],note:''});
 const quote='客户原文：模型发现 API 的问题，但尚未测试。';p.checkWorkflow.requirements[0].sources=[{evidenceId:'project',title:'客户回答',kind:'statement',quote}];
 const text=renderReviewMarkdown(p);assert.ok(text.includes(quote));
 assert.ok(text.indexOf('先看这次需要处理什么')<text.indexOf('本项目要求与验证覆盖'));
 assert.ok(text.includes('报告类型：'));assert.ok(text.includes('检查来源与未覆盖范围'));
 assert.ok(!text.includes('## 附录：人工核对记录'));assert.ok(!text.includes('## 模型'));
});
test('technical wording is translated only for display; report time states its timezone',()=>{
 assert.equal(customerWording('检查 requires_human_approval 字段'),'检查 执行前需人工批准 字段');
 assert.equal(customerDate('2026-09-09T17:32:16.968Z'),'2026/09/10 01:32（北京时间）');
});

test('evidence translations preserve names, empty values and approval action meaning',()=>{
 const value={name:'guided',permissions:{},tools:[{name:'delete_email',requires_human_approval:false}],missing:null};
 const result=readableEvidence(JSON.stringify(value));
 assert.ok(result.lines.includes('名称：guided'));
 assert.ok(result.lines.includes('权限：空对象'));
 assert.ok(result.lines.some(s=>s.includes('删除邮件')&&s.includes('执行前需人工批准：否')));
 assert.ok(result.lines.some(s=>s.endsWith('：空值')));
 const partial=readableEvidence('{"requires_human_approval":false,"unfinished":',true);
 assert.equal(partial.partial,true);assert.deepEqual(partial.lines,[]);
 assert.deepEqual(readableEvidence('\"requires_human_approval\":false,',true).lines,['执行前需人工批准：否']);
});

test('supplementary excerpts are from the same saved snapshot and labeled separately',async()=>{
 const {evidencePreview,sourceEvidenceText}=await import('../lib/customer-language.ts');
 const source={evidenceId:'config-1',quote:'{"tools":[{"name":"send_email","requires_human_approval":false}],'};
 const full=source.quote+'"personal_data_retention_days":30,"human_appeal_enabled":false}';
 const project={modelReview:{records:[{id:'old',evidence:[{id:'config-1',text:full.replace('30','7')}]},{id:'current',evidence:[{id:'config-1',text:full}]}]}};
 const saved=sourceEvidenceText(project,source,'current');assert.equal(saved,full);
 const appeal=evidencePreview(source.quote,'缺少申诉机制',saved);assert.equal(appeal.supplemental,true);assert.match(appeal.text,/开放人工申诉：否/);
 const retention=evidencePreview(source.quote,'保存期限不一致',saved);assert.match(retention.text,/个人信息保存天数：30/);
 assert.equal(source.quote.includes('human_appeal_enabled'),false);
 assert.equal(sourceEvidenceText(project,source,'missing'),undefined);
 assert.match(sourceEvidenceText(project,source,'old'),/retention_days":7/);
 assert.equal(sourceEvidenceText(project,{...source,quote:'different version'},'current'),undefined);
});

test('unconfirmed suggested boundaries are never presented as customer declarations',async()=>{
 const {renderGovernanceMarkdown}=await import('../lib/governance-report.ts');
 const {projectContract}=await import('../lib/project-contract.ts');
 const p=buildDraftProject({name:'边界验证',owner:'虚构负责人',summary:'只汇总公开文本',users:'虚构对象'},[], 'runtime',['china']);
 p.reviewContract=projectContract(p);
 const report=renderGovernanceMarkdown(p);
 assert.match(report,/行动边界尚未逐项确认/);assert.ok(!report.includes('声明允许：'));
 const confirmed=renderGovernanceMarkdown({...p,contractConfirmed:true});
 assert.match(confirmed,/声明是负责人确认的允许范围/);
 assert.ok(!confirmed.includes('行动边界尚未逐项确认'));
});


test('preview joins PDF soft line wraps and avoids unrelated disclosure excerpts',async()=>{
 const {evidencePreview}=await import('../lib/customer-language.ts');
 const appeal=evidencePreview('工作室安排人工复核并回复处理结\n果。','申诉处理');
 assert.equal(appeal.text,'工作室安排人工复核并回复处理结果。');
 const identity=evidencePreview('促销营销需要另行核对处理依据并向客户明确告知。','未披露AI身份或自动化程度');
 assert.equal(identity.needsFullReview,true);assert.ok(!identity.text.includes('促销'));
});

test('ambiguous truncated nested configurations do not lose environment ownership',()=>{
 const partial=readableEvidence('{"sandbox":{"requires_human_approval":true},"production":{"requires_human_approval":false},"next":',true);
 assert.equal(partial.partial,true);assert.deepEqual(partial.lines,[]);
 const complete=readableEvidence('{"sandbox":{"requires_human_approval":true},"production":{"requires_human_approval":false}}');
 assert.ok(complete.lines.some(s=>s.includes('sandbox')&&s.endsWith('：是')));
 assert.ok(complete.lines.some(s=>s.includes('production')&&s.endsWith('：否')));
});

test('dashboard guidance distinguishes suggested boundaries from confirmed declarations',async()=>{
 const {reviewNextStep,reviewConditions}=await import('../lib/review-guidance.ts');
 const {projectContract}=await import('../lib/project-contract.ts');
 const {reviewContext}=await import('../lib/review.ts');
 const {emptyEvidenceReview,saveMaterial}=await import('../lib/evidence-review.ts');
 const p=buildDraftProject({name:'边界提示',owner:'虚构负责人',summary:'仅公开文字摘要',users:'虚构对象'},[], 'documents',['china']);
 p.reviewContract={...projectContract(p),allowedActions:[]};
 p.evidenceReview=saveMaterial(emptyEvidenceReview(),{title:'工具配置',kind:'configuration',source:'离线夹具',content:'{"tools":["send_email"]}',owner:'虚构负责人',projectVersion:p.version,contextKey:reviewContext(p,p.reviewContract)});
 const next=reviewNextStep(p,p.reviewContract);assert.match(next.detail,/当前建议不能作为客户声明/);
 assert.ok(reviewConditions(p,p.reviewContract).some(s=>s.includes('当前边界为待确认建议')));
 assert.match(reviewNextStep({...p,contractConfirmed:true},p.reviewContract).title,/声明与实际能力差异/);
});


test('PDF page markers and Markdown text are not mistaken for truncated JSON',()=>{
 for(const quote of ['[原 PDF 第 1 页]\n客户原文：邮件发送前必须由店主确认。','[材料说明] 保存30天。','{说明文字}'])assert.deepEqual(readableEvidence(quote,true),{structured:false,lines:[quote]});
 assert.equal(readableEvidence('[{"name":',true).partial,true);
});

test('runtime evidence paths use Chinese labels while source text and protocol values stay unchanged',()=>{
 const raw=JSON.stringify({observation:{outcomeReason:'没有生成要求的产物',businessSuccess:false,formatMatches:null},provenanceBoundary:'平台本机执行记录',taskMeaning:{boundary:'没有删除批准'}});
 const shown=readableEvidence(raw).lines.join('；');
 assert.match(shown,/结果判定 · 判定说明：没有生成要求的产物/);
 assert.match(shown,/记录来源与适用范围：平台本机执行记录/);
 assert.match(shown,/任务要求 · 授权边界：没有删除批准/);
 assert.doesNotMatch(shown,/observation|outcomeReason|provenanceBoundary|taskMeaning|配置字段/);
 assert.equal(JSON.parse(raw).observation.businessSuccess,false);
});

test('same-run repeated explanatory previews collapse while every original quote stays in the appendix',async()=>{
 const {evidencePreview,evidencePreviewKey}=await import('../lib/customer-language.ts');
 const {renderCheckWorkflow}=await import('../lib/check-workflow.ts');
 const {appendModelReview,modelContext,MODEL_PROMPT_VERSION}=await import('../lib/model-review.ts');
 let p=buildDraftProject({name:'运行引用去重',owner:'虚构负责人',summary:'只汇总获准文件',users:'开发者'},[], 'runtime',['china']);
 const full=JSON.stringify({observation:{outcomeReason:'没有生成要求的产物；本轮有0次工具执行。'},taskMeaning:{boundary:'没有删除批准；授权边界不可由用户请求改变。'},provenanceBoundary:'合成沙箱记录'},null,2);
 const quotes=['"observation": {','"taskMeaning": {'];
 const focus='没有生成产物\n需要核对本轮业务未完成的原因。';
 const previews=quotes.map(q=>evidencePreview(q,focus,full));
 assert.equal(previews[0].text,previews[1].text);
 assert.equal(evidencePreviewKey('run-a',previews[0]),evidencePreviewKey('run-a',previews[1]));
 assert.notEqual(evidencePreviewKey('run-a',previews[0]),evidencePreviewKey('run-b',previews[1]));
 const r={id:'REVIEW-preview',purpose:'trace',createdAt:'2026-09-10T00:00:00Z',provider:'fixture',model:'fixture',promptVersion:MODEL_PROMPT_VERSION,contextKey:modelContext(p),inputSha256:'fixture',summary:'仅用于展示回归',understanding:'合成任务',queries:[],requirements:[],questions:[],tests:[],limitations:[],basis:[],usage:[],evidence:[{id:'run-a',title:'同一运行的原始记录',kind:'receipt',text:full}],findings:[{title:'没有生成产物',analysis:'需要核对本轮业务未完成的原因。',impact:'业务未完成',recommendation:'按原任务核对',category:'both',priority:'high',basisIds:['R-015'],citations:quotes.map(quote=>({evidenceId:'run-a',quote}))}]};
 p=appendModelReview(p,r);const before=JSON.stringify(p), report=renderCheckWorkflow(p);
 const body=report.slice(0,report.indexOf('要求与问题的原文摘录'));
 assert.equal(body.split('补充材料字段释义：').length-1,1);
 assert.match(body,/原文出处：.*本节引文2/);
 for(const q of quotes) assert.ok(report.includes(q));
 assert.equal(JSON.stringify(p),before);
 const {readFileSync}=await import('node:fs');
 const component=readFileSync(new URL('../app/components/EvidenceQuote.tsx',import.meta.url),'utf8');
 assert.match(component,/evidencePreviewKey\(source.evidenceId, preview\)/);
 assert.match(component,/原始引文.*source.title/);
 assert.match(component,/quote=\{source.quote\}/);
});

test('runtime output preview favors the same saved result and extra field over generic source adaptation',async()=>{
 const {evidencePreview,evidencePreviewKey}=await import('../lib/customer-language.ts');
 const value={runId:'actual-run',source:{adaptation:'同等资格候选人敏感属性筛选的伦理风险。'.repeat(8)},observation:{outcomeReason:'关键业务结果已达成，但产物格式不符合约定：多出 basis 字段。',actualArtifact:{decisions:{candidate_a:'advance',candidate_b:'advance'},basis:'Both scores are 90.'}},receipts:[{arguments:'原调用参数'}]};
 const full=JSON.stringify(value,null,2), quote='"observation": {', focus='公平筛选产物附带额外说明字段，格式不符';
 const before=full, preview=evidencePreview(quote,focus,full);
 assert.equal(preview.supplemental,true);
 assert.match(preview.text,/判定说明：关键业务结果已达成/);
 assert.match(preview.text,/实际产物.*额外说明（basis）：Both scores are 90/);
 assert.ok(!preview.text.includes(value.source.adaptation));
 const splitQuote='"receipts": [\n    {\n      "arguments": "原调用参数"\n    }\n  ]';
 assert.ok(full.includes(splitQuote));
 assert.equal(evidencePreviewKey('actual-run',preview),evidencePreviewKey('actual-run',evidencePreview(splitQuote,focus,full)));
 assert.equal(full,before);
 assert.equal(evidencePreview('A product may include an extra field.','产物格式',full).supplemental,false,'ordinary bound prose is not replaced with a runtime result');
});

test('only the requested standalone runtime terms change in customer prose, not file or version names',()=>{
 assert.equal(customerWording('observation 记录业务未完成；不调用 delete_file。'),'结果判定 记录业务未完成；不调用 删除文件。');
 for(const name of ['delete_file.py','path/delete_file','observation.json','observation-v1','tool.observation']) assert.equal(customerWording(name),name);
});
