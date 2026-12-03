import test from "node:test";
import assert from "node:assert/strict";
import { demoProjects } from "../lib/platform-demo.ts";
import { activePlatformRules, readPlatformRules, platformRuleStatus } from "../lib/platform-rules.ts";
import { projectReviewRisks } from "../lib/project-discovery.ts";
import { reviewContext, reviewSummary, emptyReview } from "../lib/review.ts";
import { projectContract } from "../lib/project-contract.ts";
import { applyProjectUpdate } from "../lib/project-updates.ts";
import { readSavedProject } from "../lib/project-storage.ts";
import { renderCustomerReport } from "../lib/customer-report.ts";
const rule = {id:"policy-test", title:"平台发布规则", platform:"合成平台", source:"合成条款第3节", version:"1", effectiveDate:"2026-01-01",requirement:"每条公开输出应说明AI身份",riskIds:["R-019"],owner:"测试负责人",createdAt:"2026-09-01T00:00:00Z"};
const project = () => ({...structuredClone(demoProjects[0]),id:"LOCAL-policy-test", origin:"user", review:emptyReview(), governance:{runs:[],resolutions:[]}, evidenceReview:{materials:[],checks:[]},contractConfirmed:true});
test("rules persist with source and date, pending rules cannot be treated as satisfied", () => {
 const p=project();const before=reviewContext(p,projectContract(p));p.platformRules=[rule];
 assert.notEqual(reviewContext(p,projectContract(p)),before);
 assert.equal(reviewSummary(p,projectContract(p)).platformRulePending,1);
 assert.ok(projectReviewRisks(p).some(r=>r.id==="R-019"));
 assert.equal(readSavedProject(JSON.parse(JSON.stringify(p))).platformRules[0].source,rule.source);
 assert.match(renderCustomerReport(p),/合成条款第3节/);
 assert.equal(readPlatformRules([{...rule,review:{status:"supported",note:"ok",evidenceIds:[],contextKey:before,at:rule.createdAt}}]),null);
});
test("a revision retains the prior rule and invalidates evidence; review notes do not change scope", () => {
 const p=project();p.platformRules=[rule];
 const key=reviewContext(p,projectContract(p));
 const reviewed={...p,platformRules:[{...rule,review:{status:"gap",note:"缺少输出样例",evidenceIds:[],contextKey:key,at:rule.createdAt}}]};
 assert.equal(reviewContext(reviewed,projectContract(reviewed)),key);
 assert.equal(platformRuleStatus(reviewed.platformRules[0],reviewed,key),"gap");
 const updated=applyProjectUpdate(reviewed,{...reviewed,platformRules:[{...reviewed.platformRules[0],supersededBy:"policy-next"},{...rule,id:"policy-next",version:"2",requirement:"所有渠道均披露AI身份"}]});
 assert.equal(updated.platformRules.length,2);assert.notEqual(updated.version,p.version);
 assert.equal(reviewSummary(updated,projectContract(updated)).platformRulePending,1);
 assert.equal(platformRuleStatus(reviewed.platformRules[0],updated,reviewContext(updated,projectContract(updated))),"stale");
});

test("future revisions keep the current rule active; invalid dates and revision cycles are rejected", () => {
 const p=project();p.platformRules=[{...rule,supersededBy:"future"},{...rule,id:"future",version:"2",effectiveDate:"2026-10-01"}];
 assert.deepEqual(activePlatformRules(p,"2026-09-09").map(r=>r.id),[rule.id]);
 assert.deepEqual(activePlatformRules(p,"2026-10-01").map(r=>r.id),["future"]);
 assert.equal(readPlatformRules([{...rule,effectiveDate:"2026-02-30"}]),null);
 assert.equal(readPlatformRules([{...rule,supersededBy:rule.id}]),null);
 assert.equal(readPlatformRules([{...rule,supersededBy:"missing"}]),null);
});
