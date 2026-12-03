"use client";
import { useEffect, useRef, useState } from "react";
import { readReportFile, type ReportFile } from "../../lib/report-download";

/** One customer-facing export for both saved examples and current project reports. */
export default function ReportDownload({ filename, markdown, kind = 'report' }: { filename: string; markdown: () => string; kind?: 'report' | 'appendix' }) {
  const content = markdown();
  // Bind generated links and any in-flight request to the exact report shown now.
  // An inline callback can change identity without changing that report.
  return <ReportDownloadAction key={JSON.stringify([filename, content])} filename={filename} markdown={content} kind={kind} />;
}

function ReportDownloadAction({ filename, markdown, kind }: { filename: string; markdown: string; kind: 'report' | 'appendix' }) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<ReportFile | null>(null);
  const currentFile = useRef<ReportFile | null>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); currentFile.current?.dispose(); }, []);
  const download = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    currentFile.current?.dispose(); currentFile.current = null; setFile(null);
    setBusy(true); setMessage("");
    try {
      const reportFilename = `${filename}-${kind === 'appendix' ? '报告明细与证据' : '伦理与安全检查报告'}.pdf`;
      const response = await fetch("/api/local-governance/pdf", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ markdown, filename: reportFilename, delivery: "link" }), signal: controller.signal });
      const nextFile = await readReportFile(response, reportFilename);
      if (controller.signal.aborted) { nextFile.dispose(); return; }
      currentFile.current = nextFile; setFile(nextFile);
      setMessage(nextFile.previewError || (nextFile.previewKind === "pages" ? `报告已生成，共 ${nextFile.pageCount} 页。可以预览或保存。` : "报告已生成，可以保存。"));
    } catch (error) { if (!controller.signal.aborted) setMessage(error instanceof TypeError ? "暂时无法连接报告服务，请稍后重试。网页报告仍可查看。" : error instanceof Error ? error.message : "报告生成失败，请重试。"); }
    finally { if (request.current === controller) request.current = null; if (!controller.signal.aborted) setBusy(false); }
  };
  return <div className="report-download">
    <button className="report-download-button" disabled={busy} onClick={download}>{busy ? "正在生成…" : file ? "重新生成" : kind === 'appendix' ? "下载明细附件" : "下载检查报告"}</button>
    {file && <>
      {file.previewKind === "pages" && <a className="text-link" href={file.previewUrl} target="_blank" rel="noopener noreferrer">预览报告 ↗</a>}
      {file.previewKind !== "pages" && !file.previewError && <a className="text-link" href={file.previewUrl} target="_blank" rel="noopener noreferrer">预览报告 ↗</a>}
      <a className="text-link" href={file.downloadUrl} download={file.filename} target="_blank" rel="noopener noreferrer">保存报告 ↓</a>
    </>}
    {message && <p role="status" aria-live="polite">{message}</p>}
  </div>;
}
