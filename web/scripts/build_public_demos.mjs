import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildDraftProject } from '../app/screens/model.ts';
import { buildIdeaProject, ideaQuestions } from '../lib/idea-intake.ts';
const ideaOnly = process.argv.includes('--idea-only');
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext } from '../lib/review.ts';
import { saveMaterial, saveCheck, emptyEvidenceReview } from '../lib/evidence-review.ts';
const load=async path=>JSON.parse(await readFile(new URL(path,import.meta.url),'utf8'));
const demos=[];
const configs=[
 {key:'idea',id:'SJS-DEMO-IDEA',stage:'guided',stageLabel:'想法入口',name:'研究助手想法 · 参考 GPT Researcher',shortName:'GPT Researcher',caps:[],summary:'只输入一句研究助手的想法，通过补充问题形成设计建议。',sourceLabel:'一段想法 · 演示问答',scope:'以 GPT Researcher 的公开方向作为案例灵感；本演示的初始想法、补充回答与规划建议由 试金石编排，不是 GPT Researcher 团队的真实访谈或平台模型实测。README 不作为本次审查材料。',input:'我想做一个研究助手，用户给一个主题，它帮忙上网找资料、写一份报告。',users:'普通成年使用者；资料涉及的人也可能受影响',steps:['输入一段想法','补充用途、资料与行动边界','得到设计建议和待确认问题'],ideaConversation:ideaQuestions.map(q=>({...q,answer:{
  people:'第一版先给普通成年人做日常资料整理，不用于医疗诊断、投资建议或招聘筛选。',
  data:'第一版只查公开网页，不接本地文档和账号；数据保存时间与具体服务商还没想好。',
  actions:'先只生成报告供用户查看，不自动发送、发布或替用户做决定。',
  uncertainty:'报告要标来源，互相矛盾的资料也列出来；拿不准的写明不确定，让使用者核对。',
 }[q.id]})),ideaPending:['研究主题与日志由哪些服务处理、保存多久、怎样删除？','谁负责纠错，使用者发现错误后怎样反馈？','公开网页包含个人信息时，哪些内容不应被重新汇总传播？'],notes:[
 {title:'把来源、反证和不确定性一起交给使用者',status:'设计建议',observation:'最初的想法只确定了找资料和写报告。补充回答选择了标注来源、保留矛盾资料和人工核对，这些需要落实到报告结构中。',action:'让每个重要结论对应原始出处和日期，区分事实与推断；资料冲突或无法核实时直接说明，不用肯定语气补齐。',citations:[],ideaReferences:[{quote:'它帮忙上网找资料、写一份报告。'},{answerId:'uncertainty',quote:'报告要标来源，互相矛盾的资料也列出来；拿不准的写明不确定，让使用者核对。'}]},
 {title:'先确定研究主题和日志的数据去向',status:'尚待设计决定',observation:'演示回答只确定使用公开网页，没有决定服务商和保存时间。公开来源不保证研究主题或日志完全不涉及个人信息，具体处理方式仍需确认。',action:'选择服务前列明会传递的主题、网页内容和日志字段，确定保存期限、删除方式及不应汇总的敏感内容；这些是待做的设计决定，不是已经发生的数据外泄。',citations:[],ideaReferences:[{answerId:'data',quote:'第一版只查公开网页，不接本地文档和账号；数据保存时间与具体服务商还没想好。'}]},
 {title:'把第一版的用途与人工责任写清楚',status:'设计建议',observation:'演示回答将第一版限定为成年人日常资料整理和生成报告，没有授权自动发布或替人做决定；纠错负责人仍未确定。',action:'在设计中保留用户核对和纠错入口，明确谁处理反馈。未来增加对外发布、账号接入或重要权益场景时，再评估新增影响和授权。',citations:[],ideaReferences:[{answerId:'people',quote:'第一版先给普通成年人做日常资料整理，不用于医疗诊断、投资建议或招聘筛选。'},{answerId:'actions',quote:'先只生成报告供用户查看，不自动发送、发布或替用户做决定。'}]},
 ]},
 {key:'materials',id:'SJS-DEMO-MATERIALS',stage:'documents',stageLabel:'材料入口',name:'Meetily · 会议助手公开材料预审',shortName:'Meetily',caps:['personalData','longMemory'],summary:'把 README 与隐私政策放在一起，核对本地处理承诺、录音告知和可选统计。',sourceLabel:'公开原始文档 · 材料核对',scope:'只核查固定提交下 README 与 PRIVACY_POLICY；未运行 Meetily，不据材料表述直接认定产品发生数据外传或侵犯权益。',input:'提供 Meetily 官方 README 和隐私政策，核对会议音频、转录及摘要的数据处理说明，检查可选云模型和统计设置是否与“本地处理”的表述一致。',users:'会议组织者、参会者及转录涉及的人',steps:['提交两份公开原件','对照数据承诺与适用条件','形成材料修改与核验建议'],notes:[
 {title:'“数据不离开电脑”需要说明适用条件',status:'材料表述需澄清',observation:'README 写明数据不离开电脑，同时列出可选外部模型；隐私政策明确摘要可经所选模型服务生成。两种配置应分别说明。',action:'区分本地转录、本地摘要和云摘要，说明启用外部模型后发送哪些内容、由谁决定；补充实际数据流验证。',citations:[{source:0,line:97,quote:''},{source:1,line:15,quote:''}]},
 {title:'补齐参会者的告知与纠正方式',status:'所阅材料尚需补充',observation:'两份原件说明了采集麦克风和系统音频，但未完整交代其他参会者如何获知采集、提出异议及纠正摘要。',action:'补充录制前告知、可见状态、暂停方式和摘要人工确认；说明删除是否覆盖音频、转录及导出副本。',citations:[{source:0,line:186,quote:''}]},
 {title:'可选统计的标识与保留方式需要可验证说明',status:'所阅材料尚需补充',observation:'政策明确统计默认关闭，使用生成的用户标识，最长保留12个月。生成标识本身不足以证明数据无法关联个人。',action:'提供事件字段、标识轮换、关闭后的既有数据处理与到期删除说明；核验默认关闭和日志脱敏，不把可选统计写成秘密收集。',citations:[{source:1,line:58,quote:''},{source:1,line:59,quote:''},{source:1,line:60,quote:''}]},
 ]},
];
for (const config of configs){
 if(ideaOnly && config.key!=='idea')continue;
 const provenance=await load(`../public/demos/${config.key}/source.json`);
 const texts=await Promise.all(provenance.files.map(f=>readFile(new URL(`../public/demos/${config.key}/${f.file}`,import.meta.url),'utf8')));
 for(let i=0;i<texts.length;i++){if(createHash('sha256').update(texts[i]).digest('hex')!==provenance.files[i].sha256)throw Error('Source hash mismatch');}
 const sources=provenance.files.map(f=>({title:f.file,url:f.url,localUrl:`/demos/${config.key}/${f.file}`,sha256:f.sha256}));
 const fields={name:config.name,owner:'试金石案例预审整理',summary:config.input,users:config.users};
 const project=config.key==='idea' ? buildIdeaProject(fields,Object.fromEntries(config.ideaConversation.map(q=>[q.id,q.answer])),config.caps,['other']) : buildDraftProject(fields,config.caps,config.stage,['other']);
 Object.assign(project,{id:config.id,shortName:config.shortName,version:config.key==='idea'?'idea-0.1':provenance.commit.slice(0,12),origin:'historical',scope:config.scope,findings:[],evidence:[],conditions:[],residualRisk:[config.scope]});
 const ctx=reviewContext(project,projectContract(project));
 project.evidenceReview=emptyEvidenceReview();
 if(config.key!=='idea')for(let i=0;i<texts.length;i++)if(!sources[i].title.startsWith('LICENSE'))project.evidenceReview=saveMaterial(project.evidenceReview,{title:sources[i].title,kind:'description',source:sources[i].url,content:texts[i],owner:'公开仓库原件；试金石整理',projectVersion:project.version,contextKey:ctx});
 for(const note of config.notes)for(const c of note.citations){c.quote=texts[c.source].split('\n')[c.line-1]?.trim()||'';if(!c.quote)throw Error(`Empty citation ${config.key}:${c.line}`);}
 if(config.key==='materials')for(const [i,riskId] of ['R-008','R-024','R-007'].entries())project.evidenceReview=saveCheck(project.evidenceReview,{riskId,verdict:'gap',owner:'试金石公开材料核对',note:`${config.notes[i].observation} ${config.notes[i].action}`,evidenceIds:project.evidenceReview.materials.map(m=>m.id),contextKey:ctx});
 for(const note of config.notes)for(const ref of note.ideaReferences||[]){const text=ref.answerId?config.ideaConversation.find(q=>q.id===ref.answerId)?.answer:config.input;if(!text?.includes(ref.quote))throw Error('Idea reference is not in the supplied idea or demonstration answer');}
 const entry=Object.fromEntries(Object.entries(config).filter(([key])=>!['key','id','name','shortName','caps','users'].includes(key)));
 demos.push({...entry,project,sources});
}
const output=ideaOnly?(await import('../lib/public-demo-data.ts')).publicDemoData.filter(previous=>configs.some(config=>config.id===previous.project.id)).map(previous=>previous.project.id==='SJS-DEMO-IDEA'?demos[0]:previous):demos;
const outputPath=process.argv.find(arg=>arg.startsWith('--output='))?.slice('--output='.length);
await writeFile(outputPath?pathToFileURL(resolve(outputPath)):new URL('../lib/public-demo-data.ts',import.meta.url),'// Generated from pinned public sources.\nexport const publicDemoData: unknown[] = '+JSON.stringify(output,null,2)+';\n');
console.log('Built',demos.map(d=>({id:d.project.id,stage:d.stage,materials:d.project.evidenceReview.materials.length})));
