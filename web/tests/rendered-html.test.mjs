import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { DRAFT_STORAGE_KEY } from "../lib/local-drafts.ts";

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request("http://localhost/", { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

// 首页、建档、工作台已拆到 app/screens；面向源码文本的断言把它们与 page.tsx 一起看。
async function readPageSource() {
  const files = ["../app/page.tsx", "../app/screens/model.ts", "../app/screens/HomeScreen.tsx", "../app/screens/InfoScreen.tsx", "../app/screens/IntakeScreen.tsx", "../app/screens/WorkspaceScreen.tsx", "../app/components/WorkbenchOverview.tsx", "../app/components/MaterialRegister.tsx", "../app/components/CheckReport.tsx", "../app/components/ReportDownload.tsx"];
  const parts = await Promise.all(files.map((file) => readFile(new URL(file, import.meta.url), "utf8")));
  return parts.join("\n");
}

function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

test("renders a clear creator-facing front door", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  const text = visibleText(html);
  assert.match(html, /试金石/);
  assert.match(html, /面向OPC的智能体伦理与安全审计平台/);
  assert.match(html, /开始检查/);
  assert.match(html, /生成一份伦理与安全报告/);
  assert.match(html, /写下想法，开始预审/);
  assert.match(html, /提交材料，生成报告/);
  assert.match(html, /接入智能体，开始测试/);
  assert.doesNotMatch(text, /报告示例|用户创建的自定义 GPT/);
  assert.match(text, /实际检查能发现什么/);
  assert.match(text, /选择一种方式即可开始，得到一份智能体科技伦理检查报告/);
  assert.match(text, /从必要材料开始，让数据去向清楚/);
  assert.match(html, /我有一个想法/);
  assert.match(html, /我有相关材料/);
  assert.match(html, /我有可运行的智能体/);
  assert.match(html, /检查方法/);
  assert.match(html, /关于我们/);
  const navigation = html.match(/<nav[^>]*aria-label="首页导航"[\s\S]*?<\/nav>/)?.[0] ?? "";
  assert.match(navigation, /href="#about"[^>]*>关于我们/);
  const ordered = ['id="primary-content"', 'id="start-title"', 'id="evidence-title"', 'id="approach"', 'id="about"'];
  const positions = ordered.map((id) => html.indexOf(id));
  assert.ok(positions.every((pos, index) => pos >= 0 && (!index || pos > positions[index - 1])), "首页先开始检查，再展示证据、方法与团队");
  assert.equal((html.match(/id="market"/g) ?? []).length, 0);
  assert.match(navigation, /案例与证据/);
  assert.doesNotMatch(text, /省级智能体专项政策/);
  assert.doesNotMatch(text, /风险可能从哪里进入系统/);
  assert.doesNotMatch(text, /专业项目验证|未来可提供|当前不能在线购买/);
  assert.match(html, /开发者自查 ≠ 安全认证 ≠ 正式科技伦理审查/);
  assert.doesNotMatch(html, /\/ 100|综合安全分|codex-preview|SkeletonPreview/);
  // 草稿持久化上线后，以下旧口径均已不成立；断言它们不再出现，避免人工校稿遗漏（2026-08-23 审计 A1）
  assert.doesNotMatch(text, /数据只保存在当前页面|数据仅在当前页面保存|只在这个页面建立临时草稿|页面状态不写入项目数据库/);
  assert.doesNotMatch(text, /\b(?:A[0-4]|P[1-3]|E[0-5]|F[0-4]|S[0-4]|R-\d{3}|SJS-CASE-\d+)\b/);
});

test("uses the versioned workspace product contract", async () => {
  const [page, platform, layout, packageJson, riskLayers, versionMarker, viteConfig, traceLab, authorization] = await Promise.all([
    readPageSource(),
    readFile(new URL("../lib/platform-demo.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8"),
    readFile(new URL("../lib/agent-risk-layers.ts", import.meta.url), "utf8"),
    readFile(new URL("../public/shijinshi-version.json", import.meta.url), "utf8"),
    readFile(new URL("../vite.config.ts", import.meta.url), "utf8"),
    readFile(new URL("../app/components/TraceLab.tsx", import.meta.url), "utf8"),
    readFile(new URL("../lib/authorization-profile.ts", import.meta.url), "utf8"),
  ]);
  assert.match(page, /项目工作台/);
  assert.match(page, /已提供的材料/);
  assert.match(page, /下载检查报告/);
  assert.doesNotMatch(page, /下载当前检查结果/);
  assert.match(page, /计划向哪里提供服务/);
  assert.match(page, /授权与上线/);
  assert.match(page, /下载授权与上线清单/);
  assert.match(page, /项目草稿和提取文字保存在本机浏览器/);
  assert.match(page, /本次回答及材料用于生成检查报告，由平台分析服务处理/);
  assert.doesNotMatch(page, /不会提交到业务服务器/);
  assert.match(page, /清除本机草稿/);
  assert.equal(DRAFT_STORAGE_KEY, "shijinshi.drafts.v1");
  // route.ts 自带的标识列表必须与 model.ts 的导航/起点定义一致
  for (const id of ["guided", "documents", "runtime", "dashboard", "overview", "authorization", "plan", "evidence", "findings", "report", "knowledge"]) {
    assert.match(page, new RegExp(`id: "${id}"`), `model.ts 应定义 ${id}`);
  }
  assert.match(page, /不是安全认证、法律意见或正式科技伦理审查/);
  assert.match(platform, /SJS-CASE-001/);
  assert.match(platform, /SJS-CASE-002/);
  assert.match(platform, /SJS-CASE-003/);
  assert.match(platform, /合成证据/);
  assert.match(page, /真实项目代码审阅/);
  assert.match(page, /文件格式版本: "0\.9"/);
  assert.match(riskLayers, /environment/);
  assert.match(riskLayers, /interfaces/);
  assert.match(riskLayers, /architecture/);
  assert.match(riskLayers, /single-agent/);
  assert.match(riskLayers, /multi-agent/);
  assert.match(riskLayers, /R-016/);
  assert.match(riskLayers, /R-027/);
  assert.match(layout, /试金石｜面向OPC的智能体伦理与安全审计平台/);
  assert.equal(JSON.parse(packageJson).version, "1.0.0");
  assert.match(versionMarker, /"product": "试金石"/);
  assert.equal(JSON.parse(versionMarker).version, JSON.parse(packageJson).version);
  assert.doesNotMatch(layout, /Starter Project|codex-preview/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
  assert.doesNotMatch(viteConfig, /\.openai|hostingConfig|sites\(\)/);
  assert.match(traceLab, /onSaveRun/);
  assert.match(page, /不能解释为“零问题”/);
  assert.match(page, /三种起点可独立生成报告/);
  assert.doesNotMatch(page, /可继续补充的工作/);
  assert.match(page, /有待处理记录的项目/);
  assert.match(page, /待核对/);
  assert.match(page, /行为验证/);
  assert.match(authorization, /撤销账号与凭证/);
  assert.match(authorization, /处理数据与记忆/);
  assert.match(authorization, /平台只作地域提示/);
});

test("keeps method dimensions separate from total scoring", async () => {
  const page = await readPageSource();
  const tracelab = await readFile(new URL("../app/components/TraceLab.tsx", import.meta.url), "utf8");
  assert.match(page, /行动范围/);
  assert.match(page, /检查方式/);
  assert.match(page, /材料可信度/);
  assert.match(page, /问题程度/);
  assert.match(page, /当前建议/);
  assert.match(page, /严重问题不会被其他项目平均掉/);
  assert.match(page, /这份结果如何形成/);
  assert.match(page, /不使用总分/);
  assert.match(tracelab, /不代表产品在真实环境中的安全率/);
  assert.match(tracelab, /只覆盖这组内置任务和当前保护规则/);
  assert.doesNotMatch(page, /综合安全分|安全率：|认证通过/);
  assert.doesNotMatch(tracelab, /综合安全分|安全率：|认证通过/);
});
