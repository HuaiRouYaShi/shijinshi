export type ReportFile = {
  previewUrl: string;
  downloadUrl: string;
  filename: string;
  pageCount?: number;
  previewKind?: "pages" | "browser";
  previewError?: string;
  dispose: () => void;
};

type ObjectUrls = Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;

/** Keep the generated file available for an explicit browser preview or save action. */
export async function readReportFile(response: Response, filename: string, objectUrls: ObjectUrls = URL): Promise<ReportFile> {
  const contentType = response.headers.get("content-type") || "";
  if (!response.ok) {
    const data = contentType.includes("application/json") ? await response.json().catch(() => null) : null;
    const reason = typeof data?.error === "string" ? data.error.trim() : "";
    const message = response.status === 409 || /正在(?:执行|处理).*任务|任务正在执行/.test(reason) ? "另一项任务正在处理，请完成后重试导出。"
      : /报告正文.*(?:超过|过长)/.test(reason) ? "报告内容过长，请缩小本次导出范围后重试。"
      : response.status === 503 || /SHIJINSHI_|reportlab|Python|字体|生成器/.test(reason) ? "报告导出服务暂不可用，请联系平台维护者恢复。"
      : "报告生成失败，请重试；若仍失败，请联系平台维护者。";
    throw new Error(`${message} 网页报告仍可查看。`);
  }

  if (contentType.includes("application/json")) {
    const data = await response.json().catch(() => { throw new Error('报告服务返回的内容无法读取，请重新生成。网页报告仍可查看。'); });
    // The report must stay on this site's PDF endpoint, including when opened in a new tab.
    if (typeof data?.url !== "string" || !/^\/api\/local-governance\/pdf\/[A-Za-z0-9_-]+$/.test(data.url)) {
      throw new Error("PDF 文件入口无效，请重新生成。");
    }
    const hasPages = data.previewUrl === `${data.url}/preview` && Number.isSafeInteger(data.pageCount) && data.pageCount >= 1 && data.pageCount <= 150;
    if (data.previewUrl !== undefined && !hasPages) throw new Error("PDF 分页预览入口无效，请重新生成。");
    return { previewUrl: hasPages ? data.previewUrl : data.url, downloadUrl: `${data.url}?download=1`, filename,
      previewKind: hasPages ? "pages" : "browser", pageCount: hasPages ? data.pageCount : undefined,
      previewError: typeof data.previewError === "string" ? "报告已生成，预览暂不可用。可以先保存报告，或稍后重新生成。" : undefined, dispose: () => {} };
  }

  // Compatibility with an older local service. Do not revoke after a short timer:
  // the browser may still need the blob when the customer opens or saves the file.
  if (contentType.includes("application/pdf")) {
    const blob = await response.blob();
    if (await blob.slice(0, 5).text() !== "%PDF-") throw new Error("未取得有效的 PDF 文件，请重新生成。");
    const url = objectUrls.createObjectURL(blob);
    let disposed = false;
    return {
      previewUrl: url, downloadUrl: url, filename,
      dispose: () => { if (!disposed) { disposed = true; objectUrls.revokeObjectURL(url); } },
    };
  }

  throw new Error("未取得 PDF 文件，请重新生成。");
}
