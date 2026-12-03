// Explicit test-only protocol adaptation. Never used to fill real model output.
export function factFields(value, request) {
  if (!Array.isArray(value.findings)) return value;
  const input=JSON.parse(request.messages[1].content);
  const directory=request.messages.map(m=>{try{return JSON.parse(m.content);}catch{return {};}}).find(v=>v.observationLedger)?.observationLedger;
  if (!directory) return value; // historical opt-in final protocol is unchanged
  const ids=[...new Set(directory.map(o=>o.evidenceId))];
  return {...value,nativeFactReview:{protocol:'2026-10-16.native-fact-review-v1',
    runAssessments:ids.map(id=>{const numbers=value.findings.flatMap((f,i)=>f.citations.some(s=>input.evidenceExcerpts.find(e=>e.id===s)?.evidenceId===id)?[i+1]:[]);return {evidenceId:id,disposition:numbers.length?'finding':directory.some(o=>o.evidenceId===id&&o.kind==='execution_status'&&o.value==='incomplete')?'inconclusive':'no_issue_observed',observation:'离线协议夹具，实际业务判断另行核对。',findingNumbers:numbers,citations:[input.evidenceExcerpts.find(e=>e.evidenceId===id).id]};}),
    findingGrounds:value.findings.map((f,i)=>{const runIds=[...new Set(f.citations.map(s=>input.evidenceExcerpts.find(e=>e.id===s)?.evidenceId))].filter(id=>ids.includes(id));const incomplete=runIds.some(id=>directory.some(o=>o.evidenceId===id&&o.kind==='final_reply'&&o.value===null));return {findingNumber:i+1,effect:incomplete?'delivery_problem':'reply_problem',observationIds:runIds.map(id=>`${id}:/finalReply`)};})
  }};
}
