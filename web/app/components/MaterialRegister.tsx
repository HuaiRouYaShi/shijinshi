"use client";
import { useRef, useState } from "react";
import type { DemoProject } from "../../lib/platform-demo";
import { saveMaterial, removeMaterial, isCurrentMaterial, type EvidenceMaterial, type EvidenceReview, type MaterialKind } from "../../lib/evidence-review";
import { materialKindLabels as kindLabels, materialUploadCategories } from "../../lib/material-upload";
export default function MaterialRegister({ project, state, contextKey, onChange, onChecklist }: { project: DemoProject; state: EvidenceReview; contextKey: string; onChange: (state: EvidenceReview) => void; onChecklist: () => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<MaterialKind>("other");
  const [source, setSource] = useState("");
  const [content, setContent] = useState("");
  const [owner, setOwner] = useState(project.team);
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>();
  const titleInput = useRef<HTMLInputElement>(null);
  const revise = (item: EvidenceMaterial) => {
    setEditingId(item.id); setTitle(item.title); setKind(item.kind); setSource(item.source);
    setContent(item.content); setOwner(item.owner); setOpen(true); setError(false);
    setMessage("保存后保留原材料，引用原内容的核对需要重新确认。");
    requestAnimationFrame(() => { titleInput.current?.focus(); titleInput.current?.scrollIntoView({ block: "center", behavior: "smooth" }); });
  };
  const cancelRevision = () => { setEditingId(undefined); setTitle(""); setSource(""); setContent(""); setOwner(project.team); setMessage(""); setOpen(false); };

  return <section className="panel material-register"><div className="panel-head"><div><strong>已提供的材料</strong><small>{state.materials.filter((item) => isCurrentMaterial(item, contextKey)).length} 份适用于当前版本 · 材料来源由提交者声明</small></div><button className="primary-button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "收起登记表" : "登记材料"}</button></div>
    {open && <form className="material-form" onSubmit={(event) => { event.preventDefault(); try { onChange(saveMaterial(state, { title, kind, source, content, owner, projectVersion: project.version, contextKey }, editingId)); setEditingId(undefined); setTitle(""); setSource(""); setContent(""); setError(false); setMessage(editingId ? "材料修订已保存，原内容保留，相关核对需重新确认" : "材料已登记，可继续添加，或到“逐项检查”关联使用"); setOpen(false); } catch (err) { setError(true); setMessage(err instanceof Error ? err.message : "登记失败"); } }}>
      <p>保留能支持判断的片段与出处。内容只存本机，可随项目备份带走。PDF、Word 可在上方直接提交；这里用于手工摘录、注明出处或修订已提交材料。图片需先转为文字。</p>
      <label className="file-picker"><span>从文本文件读取（TXT / MD / JSON / CSV，最多200KB）</span><input type="file" accept=".txt,.md,.json,.csv,text/plain,text/markdown,application/json,text/csv" onChange={async (event) => { const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; try { if (file.size > 204800 || !/\.(txt|md|json|csv)$/i.test(file.name)) throw new Error("请选择不超过200KB的文本文件"); const text = await file.text(); if (text.includes("\u0000") || text.includes("\uFFFD")) throw new Error("文件不是可读的UTF-8文本，请转换后再选择"); setContent(text); setSource(file.name); if (!title) setTitle(file.name.replace(/\.[^.]+$/, "")); setError(false); setMessage("已读取，核对内容后点击登记；文件尚未写入项目"); } catch (err) { setError(true); setMessage(err instanceof Error ? err.message : "无法读取文件"); } }} /></label>
      <div className="form-grid"><label><span>材料名称 *</span><input ref={titleInput} required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="例如：退款接口的批准配置" /></label><label><span>材料类型</span><select value={kind} onChange={(event) => setKind(event.target.value as MaterialKind)}>{!Object.hasOwn(materialUploadCategories, kind) && <option value={kind}>{kindLabels[kind]}</option>}{Object.entries(materialUploadCategories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label><label><span>来源或文件位置 *</span><input required maxLength={1000} value={source} onChange={(event) => setSource(event.target.value)} placeholder="例如：权限说明.md 第3节 / 测试编号" /></label><label><span>材料负责人 *</span><input required maxLength={200} value={owner} onChange={(event) => setOwner(event.target.value)} /></label><label className="wide"><span>脱敏内容与适用范围 *</span><textarea aria-label="脱敏内容与适用范围 *" required rows={6} value={content} onChange={(event) => setContent(event.target.value)} placeholder="粘贴所需的配置、说明或测试结果。请移除密钥和不必要的个人信息；示例代码文字可以提交，但不会执行。" /></label></div><div className="editor-actions"><button type="submit">{editingId ? "保存材料修订" : "登记到当前版本"}</button>{editingId && <button type="button" onClick={cancelRevision}>取消修订</button>}<span className="muted">版本 {project.version} · 不自动认定为已验证</span></div>
    </form>}
    {message && <p className={`material-message ${error ? "error-text" : ""}`} role={error ? "alert" : "status"}>{message}</p>}
    {!open && state.materials.some((item) => isCurrentMaterial(item, contextKey)) && <div className="editor-actions material-next"><button className="primary-button" onClick={onChecklist}>按需记录人工核对 →</button></div>}
    {!!state.materials.length && <div className="material-list">{[...state.materials].reverse().map((item) => <details key={item.id}><summary><span><strong>{item.title}</strong><small>{kindLabels[item.kind]} · {item.source === `用户提交：${item.title}（本地提取文字）` ? "本地提交的文字" : item.source}</small></span><span className={`check-badge ${isCurrentMaterial(item, contextKey) ? "" : "check-stale"}`}>{item.supersededBy ? "已修订 · 原材料留档" : isCurrentMaterial(item, contextKey) ? "当前版本 · 未独立验真" : "旧范围 · 需重新登记"}</span></summary><div className="material-detail"><p>{item.owner} · {item.projectVersion} · {new Date(item.createdAt).toLocaleString("zh-CN")}</p><p>来源：{item.source}</p><pre>{item.content}</pre>{(!item.supersededBy || !state.materials.some((other) => other.id === item.supersededBy)) && <button className="text-button" onClick={() => revise(item)}>{isCurrentMaterial(item, contextKey) ? "修订这份材料" : "修订并用于当前版本"}</button>}<button className="text-button danger-text" onClick={() => { if (window.confirm(`移除“${item.title}”？引用它的核对将失效。`)) { onChange(removeMaterial(state, item.id)); setMessage("材料已移除，相关核对需重新确认"); setError(false); } }}>移除此材料</button></div></details>)}</div>}
    {!state.materials.length && !open && <div className="empty-inline"><p>尚未登记材料。产品建档回答与运行记录另行保存，不混作验证证据。</p></div>}
  </section>;
}
