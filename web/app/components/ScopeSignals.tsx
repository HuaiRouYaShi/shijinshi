import EvidenceQuote from "./EvidenceQuote";
import { materialCitation } from "../../lib/display-labels";
import type { ScopeSignal } from "../../lib/scope-discovery";

export default function ScopeSignals({ signals, onConfirm, onEdit }: { signals: ScopeSignal[]; onConfirm?: (capability: string) => void; onEdit?: () => void }) {
  if (!signals.length) return null;
  return <section className="scope-signals" aria-label="从用途和材料发现的待确认点"><h3>还需要确认这些情况</h3><p>描述中出现了与这些功能有关的词句，但你还没有选择对应功能。它们暂列为待核问题，请根据实际情况确认。</p>{signals.map((s) => <article key={s.capability}><h4>{s.title}</h4><EvidenceQuote quote={s.evidence.quote} title={materialCitation(s.evidence)} /><p><strong>为什么询问：</strong>{s.reason}</p><p><strong>需要回答：</strong>{s.question}</p>{onConfirm && <button type="button" onClick={() => onConfirm(s.capability)}>这个版本涉及，加入已选功能</button>}</article>)}<p className="muted">未确认的线索会保留为待核问题，不算已声明功能，更不等于已发现违规。如果原句说的是以后再做或明确不做，请在描述中写清楚版本范围。不确定的线索先不确认，报告保留为待核问题。</p>{onEdit && <button type="button" onClick={onEdit}>返回修改产品描述</button>}</section>;
}
