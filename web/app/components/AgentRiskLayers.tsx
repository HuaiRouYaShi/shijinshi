import { agentRiskLayers, mapAgentRiskLayers } from "../../lib/agent-risk-layers";
import { riskById } from "../../lib/knowledge";
import { RiskChip } from "./RiskModal";

type Props = {
  selectedRiskIds?: string[];
  onOpenRisk?: (riskId: string) => void;
  compact?: boolean;
};

export default function AgentRiskLayers({ selectedRiskIds, onOpenRisk, compact = false }: Props) {
  const layers = selectedRiskIds ? mapAgentRiskLayers(selectedRiskIds) : agentRiskLayers.map((layer) => ({
    ...layer,
    activeRiskIds: layer.riskIds.slice(0, 3),
    activeCount: layer.riskIds.length,
  }));

  return <div className={`agent-risk-grid ${compact ? "compact" : ""}`}>
    {layers.map((layer) => <article className="agent-risk-layer" key={layer.id}>
      <div className="agent-layer-head"><strong>{layer.title}</strong>{selectedRiskIds && <b>{layer.activeCount}项相关</b>}</div>
      <p>{layer.question}</p>
      <ul>{layer.signals.map((signal) => <li key={signal}>{signal}</li>)}</ul>
      {selectedRiskIds && <div className="agent-layer-risks">
        {layer.activeRiskIds.length > 0
          ? layer.activeRiskIds.slice(0, compact ? 4 : 3).map((riskId) => onOpenRisk ? <RiskChip key={riskId} riskId={riskId} onOpen={onOpenRisk} /> : <span key={riskId}>{riskById[riskId]?.name || "待核问题"}</span>)
          : <em>本次能力声明未直接触发</em>}
        {layer.activeRiskIds.length > (compact ? 4 : 3) && <small>+{layer.activeRiskIds.length - (compact ? 4 : 3)}</small>}
      </div>}
    </article>)}
  </div>;
}
