"use client";
import { useEffect, useRef, useState } from "react";
import type { DemoProject } from "../../lib/platform-demo";
import { readSavedProject } from "../../lib/project-storage";
import { prepareProjectBackup } from "../../lib/project-backup-download";

export function downloadJSON(value: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export default function ProjectBackup({ project, onRestore }: { project: DemoProject; onRestore: (project: DemoProject) => void }) {
  return <ProjectBackupAction key={JSON.stringify(project)} project={project} onRestore={onRestore} />;
}
function ProjectBackupAction({ project, onRestore }: { project: DemoProject; onRestore: (project: DemoProject) => void }) {
  const request = useRef<AbortController | null>(null);
  const [message, setMessage] = useState("");
  const [url, setURL] = useState("");
  const [busy, setBusy] = useState(false);
  const filename = `${project.shortName}-${project.version}-项目备份.json`;
  useEffect(() => () => request.current?.abort(), []);
  const exportBackup = async () => {
    if (request.current) return;
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setURL(""); setMessage("");
    try {
      const nextURL = await prepareProjectBackup({ schema: "shijinshi.project.v2", savedAt: new Date().toISOString(), backup: project }, filename, controller.signal);
      if (!controller.signal.aborted) { setURL(nextURL); setMessage("完整项目备份已准备好，包含已保存材料文字、分析和运行记录，不含已删除的上传原件或临时凭证。请点击保存文件；入口最多保留 30 分钟，服务关闭或缓存清理后需重新生成。"); }
    } catch (error) { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "备份生成失败，请重试。"); }
    finally { if (request.current === controller) request.current = null; if (!controller.signal.aborted) setBusy(false); }
  };
  return <div className="project-backup"><button disabled={busy} onClick={exportBackup}>{busy ? "正在准备完整备份…" : url ? "重新生成项目备份（JSON）" : "下载项目备份（JSON）"}</button>{url && <a className="text-link" href={url} download={filename} target="_blank" rel="noopener noreferrer">保存完整项目备份 ↓</a>}<RestoreProjectButton onRestore={onRestore} />{message && <p role="status">{message}</p>}</div>;
}

export function RestoreProjectButton({ onRestore }: { onRestore: (project: DemoProject) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState("");
  return <div className="project-restore"><button onClick={() => input.current?.click()}>从备份恢复项目</button><input ref={input} type="file" accept=".json,application/json" hidden onChange={async (event) => {
    const file = event.target.files?.[0]; if (!file) return;
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error("备份最多10MB");
      const parsed = JSON.parse(await file.text());
      const restored = readSavedProject(parsed.backup);
      if (!restored) throw new Error("不是有效的项目备份或检查结果文件");
      onRestore(restored); setMessage("已载入备份，现有项目未覆盖；本机保存结果以页面提示为准");
    } catch (error) { setMessage(error instanceof Error ? error.message : "恢复失败"); }
    event.target.value = "";
  }} />{message && <p role="status">{message}</p>}</div>;
}
