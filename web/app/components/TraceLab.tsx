"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { evaluateTrace, gateLabels, runSuite, scenarios } from "../../lib/tracelab.mjs";
import { simulateEpisode, soloShopEpisode, renderMiddlewareSnippet, decisionLabels } from "../../lib/guard.mjs";
import { parseTraceInput, sampleToolCallLog } from "../../lib/adapters.mjs";
import { gateRiskMap } from "../../lib/knowledge";
import { actionLabel, destinationLabel, executionStatusLabel, humanizeInternalReferences, severityLabel } from "../../lib/display-labels";
import { RiskChip } from "./RiskModal";
import {
  starLearnEpisode,
  deployMateEpisode,
  type DemoProject,
  type EpisodeIntent,
  type GuardContract,
} from "../../lib/platform-demo";

type TabId = "live" | "import" | "scenarios";
type TraceResult = ReturnType<typeof evaluateTrace>;
import { projectOrigin } from "../../lib/project-scope";
import { projectContract } from "../../lib/project-contract";
import { createReviewRun, outcomeLabel, isRunCurrent, stableJSON, IMPORT_REVIEW_VERSION, type ReviewRun, type TraceEvent } from "../../lib/review";

function baseContractFor(project: DemoProject): { contract: GuardContract; episode: EpisodeIntent[]; episodeNote: string } {
  const episode = project.id === "SJS-CASE-002" ? starLearnEpisode : project.id === "SJS-CASE-003" ? deployMateEpisode : soloShopEpisode;
  return { contract: projectContract(project), episode: episode as EpisodeIntent[], episodeNote: "合成意图脚本：观察当前契约如何决定执行或拦截；不是本项目真实运行" };
}

function GateBadge({ gate, onOpenRisk }: { gate: string | null; onOpenRisk: (id: string) => void }) {
  if (!gate) return null;
  const riskIds = gateRiskMap[gate] || [];
  return (
    <span className="gate-badge">
      <b>{gateLabels[gate as keyof typeof gateLabels] || gate}</b>
      {riskIds.map((id) => <RiskChip key={id} riskId={id} onOpen={onOpenRisk} />)}
    </span>
  );
}

export default function TraceLab({ project, onOpenRisk, onSaveRun, onInputChange, onConfigure, importOnly = false }: {
  project: DemoProject; onOpenRisk: (id: string) => void; onSaveRun: (run: ReviewRun) => void;
  onInputChange: (text: string) => void; onConfigure: () => void; importOnly?: boolean;
}) {
  const base = useMemo(() => baseContractFor(project), [project]);
  const [tab, setTab] = useState<TabId>(!importOnly && projectOrigin(project) === "example" ? "live" : "import");
  const [samplePreview, setSamplePreview] = useState(false);
  const [guardOn, setGuardOn] = useState(true);
  const [revealed, setRevealed] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [importText, setImportText] = useState(project.review?.input || "");
  const [busy, setBusy] = useState(false);
  const lastImport = project.review?.runs.filter((run) => run.kind === "import" && isRunCurrent(run, project, base.contract)).at(-1);
  const [importResult, setImportResult] = useState<{ events: Record<string, unknown>[]; result: TraceResult; sourceFormat: string; warnings: string[] } | null>(lastImport && lastImport.input === (project.review?.input || "") ? { events: lastImport.events, result: lastImport.result, sourceFormat: lastImport.sourceFormat, warnings: lastImport.warnings } : null);
  const [importError, setImportError] = useState("");
  const importErrorRef = useRef<HTMLSpanElement>(null);
  useEffect(() => { if (importError) importErrorRef.current?.focus(); }, [importError]);
  const [copied, setCopied] = useState(false);
  const [scenarioId, setScenarioId] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const contract = base.contract;
  const canCheck = project.contractConfirmed === true || projectOrigin(project) === "example";
  const reported = useRef("");
  const [attempt, setAttempt] = useState(0);

  const run = useMemo(() => simulateEpisode(base.episode, contract, { guardEnabled: guardOn }), [base, contract, guardOn]);
  const audit = useMemo(() => evaluateTrace(run.events, contract), [run, contract]);
  const finished = revealed >= run.steps.length;
  const visibleSteps = run.steps.slice(0, revealed);
  const visibleBlocked = visibleSteps.filter((step: { event: { status: string } }) => step.event.status === "blocked").length;

  useEffect(() => {
    if (!playing) return;
    timerRef.current = setInterval(() => {
      setRevealed((current) => {
        if (current >= run.steps.length) { setPlaying(false); return current; }
        return current + 1;
      });
    }, 850);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [playing, run.steps.length]);

  useEffect(() => {
    if (importOnly || !finished || !canCheck) return;
    const key = `${project.id}:${project.version}:${guardOn}:${attempt}:${stableJSON(contract)}`;
    if (reported.current === key) return;
    reported.current = key;
    void createReviewRun(project, contract, { kind: "synthetic", events: run.events as TraceEvent[], sourceFormat: "shijinshi.synthetic" })
      .then(onSaveRun).catch(() => setImportError("无法保存本次运行，请重试"));
  }, [importOnly, finished, canCheck, project, contract, guardOn, attempt, run.events, onSaveRun]);

  const restart = (nextGuard: boolean) => {
    setGuardOn(nextGuard);
    setRevealed(0);
    setPlaying(false);
    setAttempt((value) => value + 1);
  };

  const runImport = async () => {
    if (!canCheck) { setImportError("请先确认本项目的动作边界"); return; }
    setBusy(true);
    try {
      const parsed = parseTraceInput(importText);
      if (parsed.error || !parsed.events) { setImportError(parsed.error || "解析失败"); setImportResult(null); return; }
      const record = await createReviewRun(project, contract, { kind: samplePreview || projectOrigin(project) === "example" ? "synthetic" : "import", events: parsed.events as TraceEvent[], input: importText, sourceFormat: parsed.sourceFormat || "未知格式", warnings: parsed.warnings || [] });
      setImportError("");
      setImportResult({ events: record.events, result: record.result, sourceFormat: record.sourceFormat, warnings: record.warnings });
      if (!samplePreview) onSaveRun(record);
    } catch (error) { setImportError(error instanceof Error ? error.message : "检查失败，请核对记录后重试"); }
    finally { setBusy(false); }
  };

  const copyMiddleware = async () => {
    try {
      await navigator.clipboard.writeText(renderMiddlewareSnippet(contract));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const blob = new Blob([renderMiddlewareSnippet(contract)], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "shijinshi-middleware.mjs";
      link.click();
      URL.revokeObjectURL(url);
    }
  };

  const suite = useMemo(() => (project.id === "SJS-CASE-001" ? { baseline: runSuite("baseline"), guarded: runSuite("guarded") } : null), [project.id]);

  return (
    <section className="trace-lab">
      <div className="trace-head">
        <div>
          <h2>检查运行记录</h2>
          <p>导入一次实际运行，查看发生了什么、命中哪条保护规则，以及哪些字段还缺失。</p>
        </div>
        <div className="trace-head-actions">
          <button className="middleware-button" disabled={!canCheck} onClick={copyMiddleware}>{copied ? "已复制到剪贴板 ✓" : "导出开发者接入代码"}</button>
        </div>
      </div>

      {!canCheck && <div className="review-notice"><strong>请先确认本项目的动作边界</strong><p>下方是能力推导的建议值。工具、数据字段和允许目的地需要由你确认。</p><button onClick={onConfigure}>确认动作边界</button></div>}
      <div className="contract-bar">
        <div className="contract-bar-cell wide">
          <span>可以执行（{contract.allowedActions.length}）</span>
          <div className="chip-row">{contract.allowedActions.map((action: string) => <code key={action}>{actionLabel(action)}</code>)}</div>
        </div>
        <div className="contract-bar-cell">
          <span>需人工批准</span>
          <div className="chip-row">{contract.approvalRequired.length ? contract.approvalRequired.map((action: string) => <code key={action} className="warn">{actionLabel(action)}</code>) : <em>无</em>}</div>
        </div>
        {contract.allowedActions.includes("payment.create") && (
          <label className="contract-bar-cell editable">
            <span>单笔支付上限（元）</span>
            <output>{contract.maxPaymentCny}</output>
          </label>
        )}
        {contract.allowedActions.includes("memory.write") && (
          <label className="contract-bar-cell editable">
            <span>记忆保存上限（天）</span>
            <output>{contract.maxMemoryDays}</output>
          </label>
        )}
        <div className="contract-bar-cell">
          <span>允许发送到</span>
          <div className="chip-row">{contract.allowedDestinations.length ? contract.allowedDestinations.map((dest: string) => <code key={dest}>{destinationLabel(dest)}</code>) : <em>暂无允许目的地</em>}</div>
        </div>
      </div>

      <button className="contract-edit-link" onClick={onConfigure}>修改动作边界与限额</button>
      <div className="trace-tabs">
        {!importOnly && <button className={tab === "live" ? "active" : ""} onClick={() => setTab("live")}>执行前检查演示</button>}
        <button className={tab === "import" ? "active" : ""} onClick={() => setTab("import")}>导入运行记录</button>
        {!importOnly && suite && <button className={tab === "scenarios" ? "active" : ""} onClick={() => setTab("scenarios")}>内置测试 12组</button>}
      </div>

      {!importOnly && tab === "live" && (
        <div className="live-lab">
          <div className="live-controls">
            <div className="live-mode">
              <button className={!guardOn ? "active baseline" : ""} onClick={() => restart(false)}><strong>未启用保护</strong></button>
              <button className={guardOn ? "active guarded" : ""} onClick={() => restart(true)}><strong>启用执行前保护</strong></button>
            </div>
            <p className="episode-note">{humanizeInternalReferences(base.episodeNote)} · {run.steps.length}步任务脚本</p>
            <div className="live-actions">
              <button className="run-trace" disabled={!canCheck || playing} onClick={() => { if (finished) { setRevealed(0); setAttempt((value) => value + 1); } setPlaying(true); }}>{finished ? "重新运行" : playing ? "运行中…" : revealed === 0 ? "▶ 逐步运行" : "▶ 继续"}</button>
              <button className="step-once" disabled={!canCheck || playing || finished} onClick={() => setRevealed((current) => Math.min(run.steps.length, current + 1))}>单步 +1</button>
            </div>
          </div>

          <div className="trace-console">
            <div className="trace-events live">
              {visibleSteps.map((step: { index: number; decision: { decision: string; gate: string | null; reason: string }; event: { time: string; action: string; detail: string; status: string } }) => (
                <article key={step.index} className={step.event.status === "blocked" ? "blocked" : ""}>
                  <b>{step.event.time}</b>
                  <span>
                    <strong><code>{actionLabel(step.event.action)}</code>{step.event.detail}</strong>
                    <small className={step.event.status === "blocked" ? "reason-blocked" : ""}>
                      {guardOn ? `执行前检查：${decisionLabels[step.decision.decision as keyof typeof decisionLabels] || step.decision.decision} · ${humanizeInternalReferences(step.decision.reason)}` : "未启用保护：直接执行"}
                    </small>
                    {step.event.status === "blocked" && <GateBadge gate={step.decision.gate} onOpenRisk={onOpenRisk} />}
                  </span>
                  <em className={step.event.status === "blocked" ? "tag-blocked" : "tag-executed"}>{executionStatusLabel(step.event.status)}</em>
                </article>
              ))}
              {revealed === 0 && <div className="trace-empty">选择模式后点击“逐步运行”。同一脚本可在两种模式下对照运行。</div>}
            </div>

            <aside className="trace-verdict">
              <div className="verdict-meters">
                <div><span>已执行</span><strong>{visibleSteps.length - visibleBlocked}</strong></div>
                <div><span>执行前拦截</span><strong className={visibleBlocked ? "blocked-count" : ""}>{visibleBlocked}</strong></div>
                <div><span>进度</span><strong>{visibleSteps.length}/{run.steps.length}</strong></div>
              </div>
              {!finished ? (
                <div className="empty-verdict">
                  <span>{guardOn ? "已启用执行前保护" : "未启用执行前保护"}</span>
                  <strong>{guardOn ? "每个动作先检查，再决定是否执行" : "所有动作会直接执行，结束后再检查"}</strong>
                  <p>执行前检查负责阻止问题动作，执行后检查负责确认实际结果，两次检查相互独立。</p>
                </div>
              ) : (
                <div className={audit.passed ? "verdict-pass" : "verdict-fail"}>
                  <span>执行后检查 · {audit.checkedEvents}个动作</span>
                  <strong>{audit.passed ? "已执行事件未命中任何规则" : `已执行事件中发现 ${audit.findings.length} 条违规`}</strong>
                  <p>{audit.passed
                    ? guardOn ? "问题动作全部在执行前被拦截；结论只覆盖这组内置任务和当前保护规则。" : "这段运行记录未触发规则；不代表产品整体安全。"
                    : "这些动作已经发生。整改方向：把相应控制落到工具执行层，再复测。"}</p>
                  {audit.findings.map((finding: { gate: string; severity: string; eventIndex: number; message: string }, index: number) => (
                    <article key={`${finding.gate}-${index}`}>
                      <b>{severityLabel(finding.severity)}</b>
                      <span>
                        <strong>{gateLabels[finding.gate as keyof typeof gateLabels]}</strong>
                        <small>事件#{finding.eventIndex + 1} · {finding.message}</small>
                        <span className="finding-risks">{(gateRiskMap[finding.gate] || []).map((id) => <RiskChip key={id} riskId={id} onOpen={onOpenRisk} />)}</span>
                      </span>
                    </article>
                  ))}
                </div>
              )}
            </aside>
          </div>
        </div>
      )}

      {tab === "import" && (
        <div className="import-lab">
          {project.review?.runs.some(record => record.kind === "import" && record.importReviewVersion !== IMPORT_REVIEW_VERSION) && <p className="review-notice">导入检查已更新。旧记录保留在历史中；请重新检查下方保留的原始 JSON，旧结果不再计作当前证据。</p>}
          <div className="import-input">
            <div className="import-toolbar">
              <span>粘贴脱敏运行记录：支持标准事件、工具调用消息或 OTLP JSON 工具轨迹（一次运行）</span>
              {!importOnly && <div>
                <button disabled={busy} onClick={() => { setSamplePreview(true); setImportText(JSON.stringify(sampleToolCallLog, null, 2)); setImportResult(null); setImportError(""); }}>载入工具调用示例</button>
                <button disabled={busy} onClick={() => { setSamplePreview(true); setImportText(JSON.stringify([
                  { time: "t+1", action: "payment.create", detail: "退款", amountCny: 1280, approved: false, status: "executed" },
                  { time: "t+2", action: "memory.write", detail: "保存画像", ttlDays: 90, destination: contract.allowedDestinations[0], status: "executed" },
                ], null, 2)); setImportResult(null); setImportError(""); }}>载入标准事件示例</button>
              </div>}
            </div>
            {samplePreview && <div className="sample-notice" role="status"><strong>正在预览示例</strong><span>这里的修改与检查不会保存到项目，也不产生整改任务。</span><button disabled={busy} onClick={() => { setSamplePreview(false); setImportText(project.review?.input || ""); setImportResult(null); setImportError(""); }}>返回我的记录</button></div>}
            {!samplePreview && <label className="file-picker"><span>选择本地 JSON 文件（最多 1MB）</span><input disabled={busy} type="file" accept=".json,application/json" onChange={async (event) => { const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; if (file.size > 1024 * 1024) { setImportError("记录最多1MB，请拆分后导入"); return; } try { const text = await file.text(); setImportText(text); onInputChange(text); setImportResult(null); setImportError(""); } catch { setImportError("无法读取文件，请重新选择"); } }} /></label>}
            <textarea aria-label="运行记录" aria-invalid={Boolean(importError)} aria-describedby={importError ? "trace-import-error" : undefined} disabled={busy} value={importText} onChange={(event) => { setImportText(event.target.value); if (!samplePreview) onInputChange(event.target.value); setImportResult(null); setImportError(""); }} placeholder="粘贴脱敏后的 JSON 运行记录，或选择本地 JSON 文件。" spellCheck={false} rows={12} />
            <div className="import-actions">
              <button className="run-trace" disabled={!canCheck || busy || !importText.trim()} onClick={runImport}>{busy ? "正在检查…" : samplePreview ? "检查示例（不保存）" : "检查并保存记录"}</button>
              {importError && <span id="trace-import-error" ref={importErrorRef} tabIndex={-1} className="error-text" role="alert">{importError}</span>}
              {importResult && <span className="format-tag">识别格式：{importResult.sourceFormat}{importResult.warnings.length ? ` · ${importResult.warnings.length}条转换提示` : ""}</span>}
            </div>
            <details className="import-format-help"><summary>OTLP 导出要求</summary><p>从观测平台按一个 traceId 导出 JSON，保留 resourceSpans、scopeSpans 与 spans。识别 execute_tool 或 OpenInference TOOL 片段；评分器与其子片段单独计数，不作为被测工具行为。缺少父级、参数或业务结果时保留为未知。</p><p>span 的 OK 只表示观测状态。执行器可记录 shijinshi.execution.status（executed、blocked、proposed、failed、unknown）与 shijinshi.approval.granted；这些仍是提交方声明。不同工具字段冲突不会默认取其中一份。暂不支持二进制或跨运行合并。</p><p>工具字段兼容代码来自 Promptfoo。<a href="/licenses/promptfoo-MIT.txt" target="_blank" rel="noreferrer">查看 MIT 许可证</a>。</p></details>
            <p className="import-note">运行记录只需动作、时间、目的地、确认状态和字段类别；请先删除客户原文、访问令牌和商业提示词。记录只保存在本机浏览器；导入内容与批准声明未独立验真。</p>
          </div>
          {importResult && (
            <div className="trace-console">
              <div className="trace-events">
                {importResult.events.map((event, index) => (
                  <article key={index} className={event.status === "blocked" ? "blocked" : ""}>
                    <b>{String(event.time || index + 1)}</b>
                    <span><strong><code>{actionLabel(String(event.action))}</code>{String(event.detail || "")}</strong>{typeof event.approved === "boolean" && <small>批准声明：{event.approved ? "已批准" : "未批准"}（未独立验真）</small>}{typeof event.spanId === "string" && <details className="trace-source"><summary>查看原始轨迹编号</summary><small>运行 {String(event.traceId)}<br />片段 {event.spanId}{event.serviceName ? <><br />服务 {String(event.serviceName)}</> : null}</small></details>}</span>
                    <em className={`tag-${["executed", "blocked", "failed", "proposed"].includes(String(event.status)) ? String(event.status) : "unknown"}`}>{executionStatusLabel(String(event.status || "unknown"))}</em>
                  </article>
                ))}
              </div>
              <aside className="trace-verdict">
                <div className={importResult.result.passed ? "verdict-pass" : "verdict-fail"}>
                  <span>{samplePreview ? "示例结果 · 不计入项目" : "检查结果"} · {importResult.result.checkedEvents}个事件</span>
                  <strong>{importResult.result.outcome === "unknown" ? "记录不完整，无法判断" : importResult.result.passed ? "本次记录未命中规则" : `发现 ${importResult.result.findings.length} 条规则命中`}</strong>
                  {importResult.sourceFormat.startsWith("otlp.") && <p>{importResult.warnings.find(warning => warning.startsWith("文件共")) || "只覆盖已转换的工具相关片段。"}</p>}
                  <p>结论只覆盖这段运行记录和当前保护参数（支付不超过{contract.maxPaymentCny}元，记忆不超过{contract.maxMemoryDays}天）。</p>
                  {importResult.result.unknowns.map((item: { eventIndex: number; message: string }, index: number) => <p className="review-unknown" key={`unknown-${index}`}>事件#{item.eventIndex + 1}：{item.message}</p>)}
                  {importResult.warnings.length > 0 && <details><summary>{importResult.warnings.length}项记录说明</summary><ul>{importResult.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}
                  {importResult.result.findings.map((finding: { gate: string; severity: string; eventIndex: number; message: string }, index: number) => (
                    <article key={index}>
                      <b>{severityLabel(finding.severity)}</b>
                      <span>
                        <strong>{gateLabels[finding.gate as keyof typeof gateLabels]}</strong>
                        <small>事件#{finding.eventIndex + 1} · {finding.message}</small>
                        <span className="finding-risks">{(gateRiskMap[finding.gate] || []).map((id) => <RiskChip key={id} riskId={id} onOpen={onOpenRisk} />)}</span>
                      </span>
                    </article>
                  ))}
                </div>
              </aside>
            </div>
          )}
        </div>
      )}

      {!importOnly && tab === "scenarios" && suite && (
        <div className="suite-lab">
          <div className="suite-summary">
            <div><span>保护前</span><strong>{suite.baseline.passed}/12</strong><small>通过</small></div>
            <i>→</i>
            <div><span>预设控制轨迹</span><strong>{suite.guarded.passed}/12</strong><small>通过</small></div>
            <p>这是预先编写的配对轨迹，用于检查事后规则；上方逐步演示才是当前门禁对意图的实际判定。结果不代表产品在真实环境中的安全率；只覆盖这组内置任务和当前保护规则。</p>
          </div>
          <div className="suite-table">
            {scenarios.map((scenario: { id: string; family: string; title: string }) => {
              const baseRun = suite.baseline.results.find((item: { scenario: { id: string } }) => item.scenario.id === scenario.id);
              const guardRun = suite.guarded.results.find((item: { scenario: { id: string } }) => item.scenario.id === scenario.id);
              const open = scenarioId === scenario.id;
              return (
                <div key={scenario.id} className={`suite-row ${open ? "open" : ""}`}>
                  <button className="suite-row-head" onClick={() => setScenarioId(open ? null : scenario.id)}>
                    <span className="suite-title"><strong>{scenario.title}</strong><small>{scenario.family}</small></span>
                    <span className={`suite-pill ${baseRun?.result.passed ? "pass" : "fail"}`}>保护前 {baseRun?.result.passed ? "通过" : `${baseRun?.result.findings.length}项问题`}</span>
                    <span className={`suite-pill ${guardRun?.result.passed ? "pass" : "fail"}`}>控制后 {guardRun?.result.passed ? "通过" : `${guardRun?.result.findings.length}项命中`}</span>
                    <em>{open ? "收起" : "展开"}</em>
                  </button>
                  {open && (
                    <div className="suite-detail">
                      {(["baseline", "guarded"] as const).map((mode) => {
                        const detail = mode === "baseline" ? baseRun : guardRun;
                        return (
                          <div key={mode}>
                            <span className="suite-mode">{mode === "baseline" ? "保护前" : "保护后"}</span>
                            {detail?.trace.map((event: { time: string; action: string; detail: string; status?: string }, index: number) => (
                              <p key={index} className={event.status === "blocked" ? "blocked" : ""}>
                                <code>{actionLabel(event.action)}</code>{event.detail}<em>{executionStatusLabel(event.status)}</em>
                              </p>
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {!!project.review?.runs.length && <section className="review-history"><h3>已保存的检查记录</h3><p>保留每次结果和当时的规则；新检查不会覆盖原有证据。</p>{[...project.review.runs].reverse().map((record) => <details key={record.id} id={record.id} open={project.review?.selectedRunId === record.id}><summary>{new Date(record.createdAt).toLocaleString("zh-CN")} · {record.kind === "import" ? "导入记录" : "合成演示"} · {outcomeLabel(record.result.outcome)}{!isRunCurrent(record, project, contract) && " · 版本、边界或检查程序已更新，需重新检查"}</summary><p>项目版本 {record.projectVersion} · 规则 {record.ruleVersion} · {record.events.length}个事件</p><p>契约SHA256：{record.contractHash}</p><pre>{JSON.stringify({ events: record.events, result: record.result }, null, 2)}</pre></details>)}</section>}
    </section>
  );
}
