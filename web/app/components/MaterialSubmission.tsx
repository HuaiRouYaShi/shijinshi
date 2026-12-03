"use client";
import { useEffect, useRef, useState } from "react";
import type { DemoProject } from "../../lib/platform-demo";
import type { EvidenceReview } from "../../lib/evidence-review";
import { appendModelReview, modelContext } from "../../lib/model-review";
import { getModelStatus, requestModelReview, type ModelStatus } from "../../lib/model-client";
import { readMaterialBatch, type SelectedMaterial } from "../../lib/material-upload";
import MaterialFilePicker from "./MaterialFilePicker";

export default function MaterialSubmission({ project, onSave, onChange, onReport }: { project: DemoProject; onSave?: (p: DemoProject) => void; onChange: (s: EvidenceReview) => void; onReport: () => void }) {
  const [files, setFiles] = useState<SelectedMaterial[]>([]);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const [modelBusy, setModelBusy] = useState(false);
  const [modelStatus, setModelStatus] = useState<ModelStatus | null>(null);
  const controller = useRef<AbortController | null>(null), latest = useRef(project);
  useEffect(() => { latest.current = project; }, [project]);
  useEffect(() => { const abort = new AbortController(); getModelStatus(abort.signal).then(setModelStatus).catch(() => { if (!abort.signal.aborted) setModelStatus({ configured: false, message: "分析服务暂不可用" }); }); return () => { abort.abort(); controller.current?.abort(); }; }, []);
  const submit = async () => {
    if (!files.length || busy || !modelStatus) return;
    setBusy(true); setMessage("正在读取完整材料…");
    controller.current = new AbortController();
    const originalContext = modelContext(project);
    try {
      const state = await readMaterialBatch(files, project, { signal: controller.current.signal, onFile: (name, index, total) => setMessage(`正在读取第 ${index} / ${total} 份材料：${name}`) });
      if (modelContext(latest.current) !== originalContext) throw new Error("提取期间项目内容变化，请按当前内容重新提交");
      const inputProject = { ...latest.current, evidenceReview: state };
      latest.current = inputProject;
      onChange(state); setFiles([]);
      if (modelStatus.configured && onSave) {
        setModelBusy(true); setMessage("材料已保存，正在提交分析…");
        try {
          const baseline = modelContext(inputProject);
          const analyzed = await requestModelReview(inputProject, "review", controller.current.signal, stage => setMessage(`材料已保存。${stage.message}`));
          if (modelContext(latest.current) !== baseline) throw new Error("分析期间项目内容变化，请重新分析，已保存内容不受影响");
          onSave(appendModelReview(latest.current, analyzed.modelReview!.records.at(-1)!));
        }
        catch (error) { setMessage(controller.current.signal.aborted ? "分析已取消，材料已保存。可进入检查报告继续分析。" : `材料已保存，分析未完成：${error instanceof Error ? error.message : "请重试"}。可进入检查报告继续分析。`); return; }
      }
      setMessage(modelStatus.configured ? "材料已保存，报告已更新。" : "材料已保存。分析服务暂不可用，当前报告仅含已有记录与初步核查。" ); onReport();
    } catch (error) { setMessage(`${error instanceof Error ? error.message : "处理失败"}。本批次尚未保存，已选文件和之前的材料保留。`); }
    finally { setBusy(false); setModelBusy(false); controller.current = null; }
  };
  return <section className="panel governance-panel material-submission" aria-busy={busy}><h2>提交材料，生成核查报告</h2><p>提交科技活动方案、伦理风险评估与应急预案、承诺书或其他材料。已有一份也能开始，报告会说明还需补充什么。</p>
    <MaterialFilePicker files={files} onChange={setFiles} disabled={busy} onError={setMessage} />
    <p className="muted">同名同内容不会重复登记；同名内容变化保存为修订，旧版留档。</p>
    <p className="muted">{!modelStatus ? "正在确认分析服务…" : modelStatus.configured ? "本次回答及材料用于生成检查报告，由平台分析服务处理。分析结果与原文引用一并保存到报告。" : "分析服务暂不可用，可以先保存材料。"}</p>
    <button className="governance-primary" disabled={!files.length || busy || !modelStatus} onClick={submit}>{busy ? "正在处理…" : modelStatus?.configured ? "分析材料并生成报告 →" : "保存材料 →"}</button>{message && <p role="status">{message}</p>}
    {busy && <button className="text-button" onClick={() => controller.current?.abort()}>{modelBusy ? "取消本次分析" : "取消读取"}</button>}
    <details><summary>文字提取与保存方式</summary><p>PDF / Word 由本机服务提取，临时原件随即删除；每份提取文字最多 200KB，保存在当前浏览器项目中。本地提取文字的行号用于定位，不等同于原文页码。超限或无法读取的文件会提示错误，不截取一部分冒充完整材料。</p></details>
  </section>;
}
