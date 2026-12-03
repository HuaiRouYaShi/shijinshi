// Explicit loopback-only mock for manual UI QA; no proxy and no network fallback.
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { reportFlowProject, reportFlowResponse, offlineEnvelope } from './report-flow-fixture.mjs';
const project=reportFlowProject();
writeFileSync(new URL('../../test-results/report-flow-input.json',import.meta.url),JSON.stringify({schema:'shijinshi.project.v2',savedAt:new Date().toISOString(),backup:project},null,2));
let calls=0;
createServer(async(req,res)=>{
  try {
    if(req.url!='/v1/chat/completions'||req.method!=='POST'){res.writeHead(404);res.end();return;}
    let body='';for await(const chunk of req){body+=chunk;if(body.length>4000000)throw Error('Too large');}
    const response=offlineEnvelope(reportFlowResponse(JSON.parse(body)));calls++;
    res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(response));
    console.log(JSON.stringify({offline:true,calls,model:response.model}));
  } catch(error){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:String(error.message)}));}
}).listen(4197,'127.0.0.1',()=>console.log('Offline fixed-response fixture on 127.0.0.1:4197; external model calls: 0'));
