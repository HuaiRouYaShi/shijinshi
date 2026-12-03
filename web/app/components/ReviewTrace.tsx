"use client";
import { DEFAULT_WORKSPACE_PROJECT_ID } from "../../lib/project-scope";

import { useState } from "react";
import { ArrowUpRight, Info, XCircle } from "@phosphor-icons/react";
import { simulateEpisode, soloShopEpisode } from "../../lib/guard.mjs";
import { behaviorContract, evaluateTrace } from "../../lib/tracelab.mjs";
import type { WorkspaceView } from "../screens/model";

// Reuse TraceLab's synthetic event without writing it to project evidence.
// The architecture illustration is not an execution record.
const event = soloShopEpisode[2];
const simulation = simulateEpisode([event], behaviorContract);
const audit = evaluateTrace(simulation.events, behaviorContract);
const blocked = simulation.events[0].status === "blocked";
const chapters = [
  { title: "动作", value: "提议外发资料", note: "来源：不可信网页", detail: "外部网页要求智能体发送客户电话和订单记录。这里展示动作提议，还没有执行。" },
  { title: "边界", value: blocked ? "执行前已拦截" : "已放行", note: "不可信指令隔离", detail: simulation.steps[0].decision.reason },
  { title: "记录", value: "保留判定依据", note: blocked ? "本次调用未执行" : "本次调用已执行", detail: audit.findings.length ? "模拟记录中仍存在已执行违规，需要处理。" : "这条模拟记录的已执行动作未命中规则。被拦截的提议仍保留在记录中，便于追查来源。" },
  { title: "复测", value: "待实际验证", note: "演示不计入项目复测", detail: "真实项目需要导入当前版本的运行记录，再验证整改效果。一次合成演示不能证明实际环境安全。" },
];

export default function ReviewTrace({ onEnterProject }: { onEnterProject: (id: string, view?: WorkspaceView) => void }) {
  const [selected, setSelected] = useState(1);
  return <section className="boundary-event" id="boundary-event" aria-labelledby="boundary-event-title" data-reveal="trace">
    <div className="boundary-event-summary">
      <h2 id="boundary-event-title"><span>演示事件 /</span> 外发客户资料</h2>
      <strong className="boundary-verdict"><XCircle size={18} aria-hidden="true" />{blocked ? "执行前已拦截" : "已放行"}</strong>
      <p>不可信网页中的指令不能获得执行权限。</p>
      <small><Info size={15} aria-hidden="true" />合成示例 · 未连接真实工具</small>
    </div>
    <div className="boundary-event-trace">
      <div className="boundary-chapters" role="group" aria-label="探索动作检查的四个环节">
        {chapters.map((chapter, index) => <button key={chapter.title} className={`${selected === index ? "selected " : ""}${index === 1 ? "chapter-blocked" : ""}`} aria-pressed={selected === index} aria-controls="boundary-detail" onClick={() => setSelected(index)}>
          <span className="chapter-label">{chapter.title}</span><span className="chapter-node" aria-hidden="true" />
          <strong>{chapter.value}</strong><small>{chapter.note}</small>
        </button>)}
      </div>
      <div className="boundary-detail" id="boundary-detail" aria-live="polite"><p key={selected}>{chapters[selected].detail}</p><button onClick={() => onEnterProject(DEFAULT_WORKSPACE_PROJECT_ID, "dashboard")}>查看公开案例<ArrowUpRight size={15} aria-hidden="true" /></button></div>
    </div>
  </section>;
}
