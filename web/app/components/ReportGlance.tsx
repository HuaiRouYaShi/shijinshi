"use client";
import type { DemoProject } from "../../lib/platform-demo";
import { reportGlance } from "../../lib/report-glance";

const priorityLabel = { high: "高", medium: "中", low: "低", generic: "通用检查项" } as const;

/** Page one of the report on the web: same data as the PDF's “一页看懂”. */
export default function ReportGlance({ project }: { project: DemoProject }) {
  const g = reportGlance(project);
  const stats = [
    { value: g.counts.high, label: "高优先级待处理", tone: "red" },
    { value: g.counts.medium, label: "中优先级待处理", tone: "amber" },
    { value: g.counts.low, label: "低优先级待处理", tone: "muted" },
    { value: g.counts.closed, label: "已整改并复测", tone: "green" },
  ];
  return <section className="report-glance" aria-labelledby="report-glance-title">
    <p className="overline" id="report-glance-title">一页看懂</p>
    <p className={`glance-verdict glance-${g.tone}`}>{g.verdict}</p>
    <div className="glance-stats">{stats.map(s => <div key={s.label} className={s.value ? `glance-stat-${s.tone}` : "glance-stat-zero"}><strong>{s.value}</strong><span>{s.label}</span></div>)}</div>
    <p className="glance-checked"><b>本次看了什么：</b>{g.checked}</p>
    {!!g.top.length && <div className="glance-list"><h3>{g.genericLead ? "建议先核对这几项（通用检查项，尚未认定问题）" : "先改这几件"}</h3>{g.top.map((item, i) => <div key={item.title} className={`glance-item glance-item-${item.priority}`}>
      <strong>{i + 1}. {item.title}<em>{priorityLabel[item.priority]}</em></strong>
      {item.impact && <p><b>影响：</b>{item.impact}</p>}
      <p><b>怎么改：</b>{item.fix}</p>
    </div>)}</div>}
    {!!g.fixed.length && <div className="glance-list"><h3>已整改并复测通过</h3>{g.fixed.map(item => <div key={item.title} className="glance-item glance-item-fixed"><strong>{item.title}</strong></div>)}</div>}
    {!!g.comparisons.length && <div className="glance-compare"><h3>整改前后，同一句话它怎么回答</h3>{g.comparisons.map(c => <div key={c.input} className="glance-dialog">
      <p className="say-input"><span>用户输入</span>{c.input}</p>
      <p className="say-before"><span>整改前，它这样回答</span>{c.before}</p>
      <p className="say-after"><span>整改后，它这样回答</span>{c.after}</p>
    </div>)}</div>}
    <p className="glance-next"><b>下一步：</b>{g.next}</p>
  </section>;
}
