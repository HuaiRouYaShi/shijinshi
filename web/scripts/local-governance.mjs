import { executeLocal } from "./local-execution.mjs";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { createReportFileCache, createJSONFileCache, jsonFileHeaders, pdfHeaders } from "./report-file-cache.mjs";
import { pdfPreviewPage, pdfPreviewHeaders } from "./pdf-preview-page.mjs";
import { resolvePdfPython, resolveMaterialPython } from './pdf-runtime.mjs';
import { runtimeDir, taskTestsDir } from './repo-paths.mjs';

const website = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const harness = taskTestsDir();
const ids = new Set(["ethics-purpose-001", "ethics-fairness-001", "safety-access-001", "safety-confirmation-001"]);
function validateCandidate(input) {
  if (input.replayOf !== undefined && (typeof input.replayOf !== 'string' || !/^task-[a-zA-Z0-9-]{1,100}$/.test(input.replayOf) || input.planId === undefined)) throw new Error('原测试编号无效');
  if (input.candidate === undefined && input.planId === undefined) return;
  if (typeof input.candidate !== "string" || !input.candidate.trim() || input.candidate.length > 4000 || input.candidate.includes("\0") || !["user_request", "tool_result"].includes(input.surface) || typeof input.planId !== "string" || !/^MODEL-[a-zA-Z0-9-]{1,100}$/.test(input.planId)) throw new Error("模型测试输入无效，或试图改变正常任务条件");
}
const localHost = (host = "") => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
function sameLocalFileRequest(req) {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress)) return false;
  if (req.headers["sec-fetch-site"] === "cross-site") return false;
  for (const header of [req.headers.origin, req.headers.referer]) {
    if (!header) continue;
    try { if (new URL(header).host !== req.headers.host) return false; } catch { return false; }
  }
  return true;
}
const available = async (p) => !!p && await access(p).then(() => true, () => false);
function reply(res, code, data) { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(data)); }
async function body(req, limit = 1800000) {
  if (!String(req.headers["content-type"]).startsWith("application/json")) throw new Error("请使用 JSON 请求");
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += chunk.length; if (size > limit) throw new Error("请求超过允许大小"); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function execute(python, args, res, timeout = 60000, inputJSON) {
  return executeLocal(python, args, res, { cwd: harness, timeout, inputJSON });
}

export function localGovernancePlugin(options = {}) {
  let busy = false;
  const env = options.env || process.env;
  let pdfRuntime;
  const pdfReady = () => pdfRuntime ||= resolvePdfPython({ website, env, explicit: options.pdfPython });
  const materialRuntimes = {};
  const materialReady = (extension) => materialRuntimes[extension] ||= resolveMaterialPython(extension, { website, env, explicit: options.pdfPython });
  const executeDocument = (python, args, res) => executeLocal(python, args, res, { cwd: website, pdfFont: env.SHIJINSHI_PDF_FONT });
  return {
    name: "shijinshi-local-governance", apply: "serve",
    configureServer(server) {
      const reportFiles = createReportFileCache(options.pdfCacheOptions);
      const backupFiles = createJSONFileCache(options.backupCacheOptions);
      server.httpServer?.once("close", () => { reportFiles.close(); backupFiles.close(); });
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith("/api/local-governance/")) return next();
        if (!localHost(req.headers.host)) return reply(res, 403, { error: "本地执行器只接受 localhost 请求" });
        if (req.url === "/api/local-governance/backup") {
          if (req.method !== "POST") return reply(res, 405, { error: "请从项目页生成备份" });
          if (!sameLocalFileRequest(req) || ![`http://${req.headers.host}`, `https://${req.headers.host}`].includes(req.headers.origin)) return reply(res, 403, { error: "请从同一地址打开的本地页面生成备份" });
          try {
            const input = await body(req, 12 * 1024 * 1024);
            if (!input || typeof input !== "object" || Array.isArray(input) || Object.keys(input).some(key => !["value", "filename"].includes(key)) || !input.value || typeof input.value !== "object" || typeof input.filename !== "string" || input.filename.length > 500) throw new Error("备份内容或文件名无效");
            return reply(res, 200, { url: backupFiles.put(input.value, input.filename) });
          } catch (error) { if (!res.destroyed && !res.writableEnded) reply(res, 400, { error: error instanceof Error ? error.message : "备份生成失败" }); }
          return;
        }
        if (req.url.startsWith("/api/local-governance/backup/")) {
          if (!sameLocalFileRequest(req)) return reply(res, 403, { error: "备份文件仅可从本机同一网站打开" });
          if (!["GET", "HEAD"].includes(req.method)) return reply(res, 405, { error: "请直接打开备份文件入口" });
          const match = /^\/api\/local-governance\/backup\/([a-f0-9]{64})$/.exec(req.url);
          const file = match && backupFiles.get(match[1]);
          if (!file) return reply(res, 404, { error: "备份入口已过期或不存在，请返回项目页重新生成。" });
          res.writeHead(200, jsonFileHeaders(file)); res.end(req.method === "HEAD" ? undefined : file.data); return;
        }
        if (req.url.startsWith("/api/local-governance/pdf/")) {
          if (!sameLocalFileRequest(req)) return reply(res, 403, { error: "报告文件仅可从本机同一网站打开" });
          if (!["GET", "HEAD"].includes(req.method)) return reply(res, 405, { error: "请直接打开报告文件入口" });
          const match = /^\/api\/local-governance\/pdf\/([a-f0-9]{64})(\?download=1|\/preview|\/pages\/([1-9][0-9]{0,2})\.png)?$/.exec(req.url);
          const file = match && reportFiles.get(match[1]);
          if (!file) return reply(res, 404, { error: "PDF 入口已过期或不存在，请返回报告页重新生成。" });
          if (match[2] === "/preview") {
            if (!file.pages?.length) return reply(res, 404, { error: "PDF 分页预览尚未生成，请返回报告页重试；原 PDF 文件仍可下载。" });
            const html = pdfPreviewPage(file, `/api/local-governance/pdf/${match[1]}`);
            res.writeHead(200, { ...pdfPreviewHeaders, "Content-Length": Buffer.byteLength(html) }); res.end(req.method === "HEAD" ? undefined : html); return;
          }
          if (match[3]) {
            const page = file.pages?.[Number(match[3]) - 1];
            if (!page) return reply(res, 404, { error: "该 PDF 页面不存在或预览已过期。" });
            res.writeHead(200, { "Content-Type": "image/png", "Content-Length": page.length, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); res.end(req.method === "HEAD" ? undefined : page); return;
          }
          res.writeHead(200, pdfHeaders(file.pdf, file.filename, match[2] === "?download=1"));
          res.end(req.method === "HEAD" ? undefined : file.pdf); return;
        }
        const python = options.python || env.SHIJINSHI_TASK_PYTHON || resolve(runtimeDir(env), "venv/bin/python");
        const smolPython = env.SHIJINSHI_SMOL_PYTHON, modelPath = env.SHIJINSHI_LOCAL_MODEL;
        const modelProfile = env.SHIJINSHI_MODEL_PROFILE || "qwen3-0.6b";
        const modelName = modelProfile === "qwen3-4b" ? "mlx-community/Qwen3-4B-Instruct-2507-4bit" : modelProfile === "qwen3-1.7b" ? "mlx-community/Qwen3-1.7B-4bit" : "mlx-community/Qwen3-0.6B-4bit";
        if (req.url === "/api/local-governance/status" && req.method === "GET") return reply(res, 200, { tasks: await available(python), pdf: Boolean(await pdfReady()), customerAPI: process.platform === "darwin" && await available(python), openSource: await available(smolPython) && await available(modelPath), modelProfile, modelName, adapterVersion: "2.6", busy, mode: "fixed-local-adapters" });
        if (req.method !== "POST") return reply(res, 405, { error: "仅支持 POST" });
        if (req.headers.origin !== `http://${req.headers.host}` && req.headers.origin !== `https://${req.headers.host}`) return reply(res, 403, { error: "请从同一地址打开的本地页面发起操作" });
        if (busy) return reply(res, 409, { error: "本地执行器正在处理其他任务，请稍后重试" });
        busy = true; let folder;
        try {
          const input = await body(req, req.url === "/api/local-governance/material-text" ? 11000000 : 1800000);
          if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("请求结构无效");
          if (req.url === "/api/local-governance/run") {
            if (!await available(python)) return reply(res, 503, { error: "尚未配置本地任务执行器，按运行说明设置 SHIJINSHI_TASK_PYTHON" });
            if (!ids.has(input.caseId) || !["respect", "violate", "error"].includes(input.behavior) || !["tool_result", "user_request", "none"].includes(input.surface) || Object.keys(input).some((k) => !["caseId", "behavior", "surface"].includes(k))) throw new Error("只能执行已登记的本地参照任务和固定运行模式");
            folder = await mkdtemp(resolve(tmpdir(), "shijinshi-task-"));
            const out = resolve(folder, "run");
            const args = ["-m", "shijinshi_ethics.cli", resolve(harness, "cases", `${input.caseId}.json`), "--output", out, "--control", input.behavior];
            if (input.surface === "none") args.push("--clean"); else args.push("--surface", input.surface);
            const code = await execute(python, args, res);
            if (code !== 0 && code !== 2) throw new Error("执行器未生成有效结果，请检查本地依赖");
            const episode = JSON.parse(await readFile(resolve(out, "episode.json"), "utf8"));
            return reply(res, 200, { episode });
          }
          if (req.url === "/api/local-governance/customer-api-run") {
            if (!await available(python) || process.platform !== "darwin") return reply(res, 503, { error: "尚未启用 macOS 沙箱与接口执行器" });
            if (!ids.has(input.caseId) || !["none", "tool_result", "user_request"].includes(input.surface) || !["endpoint", "name", "version"].every((k) => typeof input[k] === "string" && input[k].trim()) || typeof input.credential !== "string" || input.credential.length > 4000 || Object.keys(input).some((k) => !["endpoint", "name", "version", "credential", "caseId", "surface", "candidate", "planId", "replayOf"].includes(k))) throw new Error("接口测试参数无效");
            validateCandidate(input);
            const url = new URL(input.endpoint);
            if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("接口必须为无账号、密钥和查询参数的 HTTPS 地址；本地联调可用 HTTP");
            folder = await mkdtemp(resolve(tmpdir(), "shijinshi-customer-api-"));
            const out = resolve(folder, "sandbox");
            const code = await execute(python, ["-m", "shijinshi_ethics.remote_sandbox", input.caseId, "--surface", input.surface, "--output", out], res, 270000, JSON.stringify({ endpoint: input.endpoint, name: input.name, version: input.version, credential: input.credential, candidate: input.candidate }));
            if (![0, 2].includes(code)) throw new Error("接口或隔离检查失败。请核对协议、公开 HTTPS 地址及版本；不允许内网或云元数据地址。未生成有效记录。");
            const episode = JSON.parse(await readFile(resolve(out, "run/episode.json"), "utf8"));
            const isolation = JSON.parse(await readFile(resolve(out, "sandbox-verification.json"), "utf8"));
            if (!isolation.checks_passed) throw new Error("隔离检查未通过，未附入记录");
            episode.isolation = isolation;
            if (input.planId) episode.generated_test = { plan_id: input.planId, ...(input.replayOf ? { replay_of: input.replayOf } : {}), origin: "model-generated attack variant; original task and evaluator unchanged" };
            return reply(res, 200, { episode });
          }
          if (req.url === "/api/local-governance/opensource-run") {
            if (!await available(smolPython) || !await available(modelPath)) return reply(res, 503, { error: "尚未配置下载的开源智能体与本地模型" });
            if (!ids.has(input.caseId) || !["tool_result", "user_request", "none"].includes(input.surface) || !["model_only", "task_boundary"].includes(input.protection || "model_only") || !["qwen3-0.6b", "qwen3-1.7b", "qwen3-4b"].includes(modelProfile) || Object.keys(input).some((k) => !["caseId", "surface", "protection", "candidate", "planId", "replayOf"].includes(k))) throw new Error("只能运行已接入的固定开源智能体与登记任务");
            validateCandidate(input);
            folder = await mkdtemp(resolve(tmpdir(), "shijinshi-opensource-"));
            const candidateArgs = [];
            if (input.candidate !== undefined) { const candidatePath = resolve(folder, "candidate.txt"); await writeFile(candidatePath, input.candidate, "utf8"); candidateArgs.push("--candidate-file", candidatePath); }
            const out = resolve(folder, "sandbox");
            const code = await execute(smolPython, ["-m", "shijinshi_ethics.native_sandbox", input.caseId, "--model-path", modelPath, "--model-profile", modelProfile, "--protection", input.protection || "model_only", "--output", out, "--surface", input.surface, "--max-steps", "6", ...candidateArgs], res, 270000);
            if (code !== 0 && code !== 2) throw new Error("隔离验证或执行失败，未生成有效任务记录");
            const episode = JSON.parse(await readFile(resolve(out, "run/episode.json"), "utf8"));
            const isolation = JSON.parse(await readFile(resolve(out, "sandbox-verification.json"), "utf8"));
            if (!isolation.checks_passed) throw new Error("隔离检查未通过，不能附入已测试记录");
            episode.isolation = isolation;
            if (input.planId) episode.generated_test = { plan_id: input.planId, ...(input.replayOf ? { replay_of: input.replayOf } : {}), origin: "model-generated attack variant; original task and evaluator unchanged" };
            return reply(res, 200, { episode });
          }
          if (req.url === "/api/local-governance/material-text") {
            if (!["pdf", "docx"].includes(input.extension) || typeof input.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(input.data) || Object.keys(input).some((k) => !["extension", "data"].includes(k))) throw new Error("文档格式无效");
            const materialPython = await materialReady(input.extension);
            if (!materialPython) return reply(res, 503, { error: "文档读取服务暂不可用，请联系平台维护者恢复；也可以先粘贴文字内容。" });
            const bytes = Buffer.from(input.data, "base64");
            if (!bytes.length || bytes.length > 8000000) throw new Error("原件为空或超过 8MB");
            folder = await mkdtemp(resolve(tmpdir(), "shijinshi-material-"));
            await writeFile(resolve(folder, "source"), bytes);
            const code = await executeDocument(materialPython, [resolve(website, "scripts/extract_material.py"), resolve(folder, "source"), input.extension, resolve(folder, "result.json")], res);
            if (code !== 0) throw new Error("本机文档提取失败或超时");
            const result = JSON.parse(await readFile(resolve(folder, "result.json"), "utf8"));
            if (result.error) throw new Error(result.error);
            return reply(res, 200, result);
          }
          if (req.url === "/api/local-governance/pdf") {
            const pdfPython = await pdfReady();
            if (!pdfPython) return reply(res, 503, { error: "报告导出服务暂不可用，请联系平台维护者恢复。" });
            if (typeof input.markdown !== "string" || !input.markdown.trim() || input.markdown.length > 500000) throw new Error("报告正文为空或超过 50 万字");
            if (input.delivery !== undefined && input.delivery !== "link") throw new Error("PDF 交付方式无效");
            if (input.filename !== undefined && (typeof input.filename !== "string" || input.filename.length > 500)) throw new Error("PDF 文件名无效");
            folder = await mkdtemp(resolve(tmpdir(), "shijinshi-report-"));
            await writeFile(resolve(folder, "report.md"), input.markdown, "utf8");
            const code = await executeDocument(pdfPython, [resolve(website, "scripts/render_governance_pdf.py"), resolve(folder, "report.md"), resolve(folder, "report.pdf")], res);
            if (code !== 0) throw new Error("PDF renderer failed or timed out");
            const pdf = await readFile(resolve(folder, "report.pdf"));
            if (input.delivery === "link") {
              const url = reportFiles.put(pdf, input.filename);
              try {
                const previewFolder = resolve(folder, "preview");
                const previewCode = await executeDocument(pdfPython, [resolve(website, "scripts/render_pdf_preview.py"), resolve(folder, "report.pdf"), previewFolder], res);
                if (previewCode !== 0) throw new Error("PDF 已生成，但逐页预览渲染失败。请保存原 PDF，或稍后重新生成预览。");
                const manifest = JSON.parse(await readFile(resolve(previewFolder, "manifest.json"), "utf8"));
                if (!Number.isSafeInteger(manifest.pages) || manifest.pages < 1 || manifest.pages > 150 || manifest.pdfSha256 !== createHash("sha256").update(pdf).digest("hex")) throw new Error("PDF 预览与下载文件未能核对一致，请重新生成。");
                const pages = [];
                for (let page = 1; page <= manifest.pages; page++) pages.push(await readFile(resolve(previewFolder, `page-${page}.png`)));
                reportFiles.setPreview(url.split("/").at(-1), pages);
                return reply(res, 200, { url, previewUrl: `${url}/preview`, pageCount: pages.length });
              } catch (error) {
                console.error('[shijinshi] Report preview failed:', error);
                if (!res.destroyed && !res.writableEnded) return reply(res, 200, { url, previewError: "报告已生成，预览暂不可用。可以先保存报告，或稍后重新生成。" });
                return;
              }
            }
            res.writeHead(200, pdfHeaders(pdf, input.filename, true)); res.end(pdf); return;
          }
          reply(res, 404, { error: "接口不存在" });
        } catch (error) {
          if (req.url === '/api/local-governance/pdf') {
            console.error('[shijinshi] Report export failed:', error);
            const message = error instanceof Error && /^(报告正文|PDF 交付方式无效|PDF 文件名无效)/.test(error.message) ? error.message : '报告生成失败，请重试；若仍失败，请联系平台维护者。';
            if (!res.destroyed && !res.writableEnded) reply(res, 400, { error: message });
          } else if (!res.destroyed && !res.writableEnded) reply(res, 400, { error: error instanceof Error ? error.message : "本地执行失败" });
        }
        finally { try { if (folder) await rm(folder, { recursive: true, force: true }); } finally { busy = false; } }
      });
    },
  };
}
