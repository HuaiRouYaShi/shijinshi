const escapeHTML = value => String(value).replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));

export function pdfPreviewPage(file, path) {
  if (!/^\/api\/local-governance\/pdf\/[a-f0-9]{64}$/.test(path) || !file.pages?.length) throw new Error("PDF 预览不可用");
  const title = escapeHTML(file.filename);
  const pages = file.pages.map((page, index) => {
    // Reserve each actual PNG's geometry before lazy loading so a page anchor
    // does not drift as the preceding report images arrive.
    if (!Buffer.isBuffer(page) || page.length < 24 || page.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || page.subarray(12, 16).toString('ascii') !== 'IHDR') throw new Error('PDF 分页图像无效');
    const width = page.readUInt32BE(16), height = page.readUInt32BE(20);
    if (!width || !height || width > 2000 || height > 2000) throw new Error('PDF 分页图像尺寸无效');
    return `<section id="page-${index + 1}" aria-label="第 ${index + 1} 页"><h2>第 ${index + 1} 页 / 共 ${file.pages.length} 页</h2><img src="${path}/pages/${index + 1}.png" width="${width}" height="${height}" alt="检查报告第 ${index + 1} 页，由原 PDF 渲染" loading="${index ? "lazy" : "eager"}"></section>`;
  }).join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title} · PDF 预览</title><style>
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#121613;color:#efece1;font:17px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}header{max-width:1100px;margin:auto;padding:30px 22px 20px}h1{font-size:clamp(22px,3vw,34px);line-height:1.4;margin:0 0 12px;overflow-wrap:anywhere}p{margin:8px 0;color:#c7c9bf}a{color:#e4c36f}nav{display:flex;flex-wrap:wrap;gap:12px;margin-top:18px}nav a{border:1px solid #8a7950;padding:9px 15px;text-decoration:none}.save{background:#d9b764;color:#171a15;font-weight:650}main{max-width:1050px;margin:auto;padding:0 20px 48px}section{scroll-margin-top:20px;margin:12px 0 32px}h2{font-size:16px;font-weight:500;color:#c7c9bf;margin:0 0 10px}img{display:block;width:100%;height:auto;background:#fff;box-shadow:0 4px 22px #0005}footer{max-width:1100px;margin:auto;padding:0 22px 28px}a:focus-visible{outline:3px solid #fff;outline-offset:4px}@media print{header,footer,h2{display:none}body,main{background:#fff;padding:0}section{break-after:page;margin:0}img{box-shadow:none}}
</style></head><body><header><h1>${title}</h1><p>PDF 逐页预览 · 共 ${file.pages.length} 页</p><p>以下页面直接由本次生成的 PDF 渲染，与下载文件内容一致。</p><nav aria-label="报告操作"><a class="save" href="${path}?download=1" download>保存 PDF 文件 ↓</a><a href="#page-1">第一页</a><a href="#page-${file.pages.length}">最后一页</a></nav></header><main>${pages}</main><footer><p>此预览仅在本机内存最多保留 30 分钟，关闭服务或缓存清理后失效。若页面图片无法加载，请返回报告页重新生成。</p><a href="${path}?download=1" download>保存 PDF 文件 ↓</a></footer></body></html>`;
}

export const pdfPreviewHeaders = {
  "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'; script-src 'none'",
  "Referrer-Policy": "same-origin",
};
