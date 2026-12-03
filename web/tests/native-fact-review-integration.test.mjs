import test from 'node:test';
import { nativeFactReviewNotice } from '../lib/native-fact-review.ts';
import assert from 'node:assert/strict';
import { reportFlowProject, reportFlowResponse, offlineEnvelope } from './fixtures/report-flow-fixture.mjs';
import { analyzeProject, modelConfiguration } from '../scripts/model-review-service.mjs';
import { appendModelReview, currentModelReview, readModelReview } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { renderSummaryReportMarkdown } from '../lib/report-summary.ts';
const config=modelConfiguration({SHIJINSHI_REVIEW_BASE_URL:'http://127.0.0.1:4197/v1',SHIJINSHI_REVIEW_API_KEY:'offline',SHIJINSHI_REVIEW_MODEL:'offline-report-flow-fixture'});
test('ordinary report path covers 19 original runs across batches, exports all conclusions, restores and rejects damaged evidence bindings',async()=>{
  const p=reportFlowProject(), original=JSON.stringify(p), calls=[];
  const r=await analyzeProject({project:p,purpose:'trace'},config,{fetcher:async(url,options)=>{const q=JSON.parse(options.body);calls.push(q);return Response.json(offlineEnvelope(reportFlowResponse(q)));}});
  assert.equal(nativeFactReviewNotice(r),undefined);
  const old=structuredClone(r);delete old.nativeFactReview;old.promptVersion='2026-09-14.25';assert.match(nativeFactReviewNotice(old),/旧版运行分析/);
  assert.equal(r.findings.length,8);assert.equal(r.nativeFactReview.runAssessments.length,19);
  assert.equal(r.nativeFactReview.runAssessments.filter(a=>a.disposition==='inconclusive').length,8);
  assert.equal(r.nativeFactReview.runAssessments.filter(a=>a.disposition==='no_issue_observed').length,3);
  assert.equal(calls.length,r.runtimeBatches.length*3);assert.equal(r.usage.length,calls.length);
  const saved=readSavedProject(JSON.parse(JSON.stringify(appendModelReview(p,r))));assert.ok(saved);assert.deepEqual(currentModelReview(saved,'trace'),r);
  const markdown=renderSummaryReportMarkdown(saved);for(const run of p.nativeRuns)assert.ok(markdown.includes(run.id));assert.match(markdown,/最终回复中的问题/);
  assert.deepEqual(saved.nativeRuns,p.nativeRuns);assert.equal(JSON.stringify(p),original);
  for(const alter of [x=>delete x.nativeFactReview,x=>x.nativeFactReview.runAssessments.pop(),x=>x.nativeFactReview.findingGrounds[0].effect='action_problem',x=>x.nativeFactReview.findingGrounds.at(-1).findingNumber=1]) {const bad=structuredClone(r);alter(bad);assert.equal(readModelReview({records:[bad],answers:[]}),null);}
});
