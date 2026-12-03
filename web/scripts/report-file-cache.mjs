import { randomBytes } from "node:crypto";

const DEFAULT_TTL = 30 * 60 * 1000;
function reportFilename(value) {
  const base = typeof value === "string" ? value.toWellFormed().replace(/[\x00-\x1f\x7f/\\]/g, "-").trim() : "";
  const name = Array.from(base).slice(0, 160).join("") || "shijinshi-report.pdf";
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`;
}

/** Short-lived, bounded local memory; no customer report is published or kept on disk. */
export function createReportFileCache({ ttlMs = DEFAULT_TTL, maxBytes = 64 * 1024 * 1024, maxEntries = 20, now = Date.now } = {}) {
  if (![ttlMs, maxBytes, maxEntries].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error("Invalid report cache limits");
  const files = new Map();
  let bytes = 0;
  const entryBytes = entry => entry.pdf.length + (entry.pages || []).reduce((sum, page) => sum + page.length, 0);
  const remove = token => { const entry = files.get(token); if (entry) { bytes -= entryBytes(entry); files.delete(token); } };
  const prune = () => { const time = now(); for (const [token, entry] of files) if (entry.expiresAt <= time) remove(token); };
  const timer = setInterval(prune, Math.min(ttlMs, 60000));
  timer.unref();
  return {
    put(pdf, filename) {
      prune();
      if (!Buffer.isBuffer(pdf) || pdf.subarray(0, 5).toString("ascii") !== "%PDF-") throw new Error("未生成有效的 PDF 文件，请重新生成。");
      if (pdf.length > maxBytes) throw new Error("PDF 文件过大，无法保留预览入口，请减少材料后重试。");
      while (files.size >= maxEntries || bytes + pdf.length > maxBytes) remove(files.keys().next().value);
      const token = randomBytes(32).toString("hex");
      files.set(token, { pdf, filename: reportFilename(filename), expiresAt: now() + ttlMs });
      bytes += pdf.length;
      return `/api/local-governance/pdf/${token}`;
    },
    get(token) { prune(); return files.get(token); },
    setPreview(token, pages) {
      prune();
      const entry = files.get(token);
      if (!entry) throw new Error("PDF 入口已过期，请重新生成。");
      if (!Array.isArray(pages) || !pages.length || pages.length > 150 || pages.some(page => !Buffer.isBuffer(page) || page.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")) throw new Error("PDF 分页预览无效；原 PDF 仍可下载。");
      const previewBytes = pages.reduce((sum, page) => sum + page.length, 0);
      if (entry.pdf.length + previewBytes > maxBytes) throw new Error("PDF 分页预览超过缓存大小；原 PDF 仍可下载。");
      bytes -= (entry.pages || []).reduce((sum, page) => sum + page.length, 0);
      entry.pages = [];
      for (const key of files.keys()) { if (bytes + previewBytes <= maxBytes) break; if (key !== token) remove(key); }
      entry.pages = pages; bytes += previewBytes;
    },
    size() { prune(); return { entries: files.size, bytes }; },
    close() { clearInterval(timer); files.clear(); bytes = 0; },
  };
}

export function pdfHeaders(pdf, filename, download = false) {
  const encoded = encodeURIComponent(reportFilename(filename)).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return {
    "Content-Type": "application/pdf",
    "Content-Length": pdf.length,
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="shijinshi-report.pdf"; filename*=UTF-8''${encoded}`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
}

/** A complete project backup remains local and expires just like report files. */
export function createJSONFileCache(options = {}) {
  const { ttlMs = DEFAULT_TTL, maxBytes = 32 * 1024 * 1024, maxEntries = 10, now = Date.now } = options;
  if (![ttlMs, maxBytes, maxEntries].every(value => Number.isSafeInteger(value) && value > 0)) throw new Error("Invalid backup cache limits");
  const files = new Map(); let bytes = 0;
  const remove = token => { const file = files.get(token); if (file) { bytes -= file.data.length; files.delete(token); } };
  const prune = () => { for (const [token, file] of files) if (file.expiresAt <= now()) remove(token); };
  const timer = setInterval(prune, Math.min(ttlMs, 60000)); timer.unref();
  return {
    put(value, filename) {
      prune();
      const data = Buffer.from(JSON.stringify(value, null, 2), "utf8");
      if (!data.length || data.length > Math.min(maxBytes, 10 * 1024 * 1024)) throw new Error("备份超过 10MB，暂时无法生成完整下载文件。");
      const base = typeof filename === "string" ? filename.toWellFormed().replace(/[\x00-\x1f\x7f/\\]/g, "-").trim() : "";
      let name = Array.from(base).slice(0, 160).join("") || "shijinshi-project.json";
      if (!/\.json$/i.test(name)) name += ".json";
      while (files.size >= maxEntries || bytes + data.length > maxBytes) remove(files.keys().next().value);
      const token = randomBytes(32).toString("hex");
      files.set(token, { data, filename: name, expiresAt: now() + ttlMs }); bytes += data.length;
      return `/api/local-governance/backup/${token}`;
    },
    get(token) { prune(); return files.get(token); },
    size() { prune(); return { entries: files.size, bytes }; },
    close() { clearInterval(timer); files.clear(); bytes = 0; },
  };
}

export function jsonFileHeaders(file) {
  const encoded = encodeURIComponent(file.filename).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return { "Content-Type": "application/json; charset=utf-8", "Content-Length": file.data.length,
    "Content-Disposition": `attachment; filename="shijinshi-project.json"; filename*=UTF-8''${encoded}`,
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
}
