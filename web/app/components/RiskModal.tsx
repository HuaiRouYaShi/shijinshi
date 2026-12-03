"use client";

import { useEffect, useRef } from "react";
import { riskById, resolveRiskSources } from "../../lib/knowledge";
import { humanizeInternalReferences, severityLabel } from "../../lib/display-labels";

export function RiskChip({ riskId, onOpen }: { riskId: string; onOpen: (id: string) => void }) {
  const known = Boolean(riskById[riskId]);
  if (!known) return <span className="risk-chip static">待核问题</span>;
  return (
    <button className="risk-chip" onClick={() => onOpen(riskId)} title={riskById[riskId].name}>
      {riskById[riskId].name}
    </button>
  );
}

export default function RiskModal({ riskId, onClose }: { riskId: string | null; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!riskId || !element) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    element.showModal();
    return () => { element.close(); if (previous?.isConnected) previous.focus(); };
  }, [riskId]);
  if (!riskId) return null;
  const risk = riskById[riskId];
  if (!risk) return null;
  const sources = resolveRiskSources(risk);

  return (
    <dialog ref={dialog} className="risk-modal-backdrop" onCancel={onClose} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }} aria-label={risk.name}>
      <article className="risk-modal" onClick={(event) => event.stopPropagation()}>
        <header>
          <div>
            <p>{risk.domainName}</p>
            <h2>{risk.name}</h2>
          </div>
          <div className="risk-modal-meta">
            <span className="severity-band">参考程度：{severityLabel(risk.defaultSeverity)}</span>
            <button className="risk-modal-close" onClick={onClose} aria-label="关闭">✕</button>
          </div>
        </header>
        <div className="risk-modal-body">
          <section><span>何时需要检查</span><p>{humanizeInternalReferences(risk.trigger)}</p></section>
          <section><span>为什么会有风险</span><p>{humanizeInternalReferences(risk.mechanism)}</p></section>
          <section><span>至少要做什么</span><p>{humanizeInternalReferences(risk.minimumControls)}</p></section>
          <section><span>需要什么材料</span><p>{humanizeInternalReferences(risk.minimumEvidence)}</p></section>
          <section><span>怎样测试</span><p>{humanizeInternalReferences(risk.testMethod)}</p></section>
          <section className="expert-trigger"><span>何时需要专业人员</span><p>{humanizeInternalReferences(risk.expertReferralTrigger)}</p></section>
        </div>
        <footer>
          <span>规范来源</span>
          <div>
            {sources.map((norm) => (
              <a key={norm.id} href={norm.url} target="_blank" rel="noreferrer">
                <b>{norm.publisher}</b>{norm.title}<small>{norm.status} · {norm.issued}</small>
              </a>
            ))}
          </div>
          <p className="risk-modal-note">本页列出可能相关的要求和检查方法，不构成法律结论；是否适用还要结合开发者身份、服务地区和具体功能判断。</p>
        </footer>
      </article>
    </dialog>
  );
}
