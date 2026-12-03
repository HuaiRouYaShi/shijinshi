"use client";

import type { DemoProject } from "../../lib/platform-demo";
import { projectReviewRisks } from "../../lib/project-discovery";
import { useState } from "react";
import { riskMatrix, riskDomains, normLedger, resolveRiskSources } from "../../lib/knowledge";
import { humanizeInternalReferences, severityLabel } from "../../lib/display-labels";
import { normReview } from "../../lib/norm-review";
import NormReviewPanel, { normApplicabilityLabel, normForceLabel } from "./NormReviewPanel";

const statusOrder = ["法律法规", "政策文件", "技术文件", "国际文件", "国际标准", "政府框架", "行业实践", "标准草案"] as const;

export default function KnowledgeView({ project, onOpenRisk, onSave }: { project: DemoProject; onOpenRisk: (id: string) => void; onSave?: (project: DemoProject) => void }) {
  const [tab, setTab] = useState<"risks" | "norms">("risks");
  const [domainFilter, setDomainFilter] = useState<string | null>(null);

  const [all, setAll] = useState(false);
  const [query, setQuery] = useState("");
  const [sourceType, setSourceType] = useState("");
  const [year, setYear] = useState("");
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const matches = (...values: string[]) => words.every(word => values.join(" ").toLocaleLowerCase().includes(word));
  const applicable = projectReviewRisks(project);
  const pool = all ? riskMatrix : applicable;
  const visibleRisks = pool.filter((risk) => (!domainFilter || risk.domainId === domainFilter) && matches(risk.name, risk.domainName, risk.mechanism, risk.trigger, risk.minimumControls, ...resolveRiskSources(risk).flatMap(norm => [norm.title, norm.publisher])));
  const checks = normReview(project).checks;
  const applicabilityByNorm = new Map(checks.map(check => [check.normId, normApplicabilityLabel(check.applicability)]));
  const excludedSourceIds = new Set(checks.filter(check => ["not_applicable", "not_effective", "unverified"].includes(check.applicability)).map(check => check.normId));
  const sourceIds = new Set([
    ...applicable.flatMap(resolveRiskSources).map(source => source.id).filter(id => !excludedSourceIds.has(id)),
    ...checks.filter(check => ["applicable", "conditional", "reference"].includes(check.applicability)).map(check => check.normId),
  ]);
  const norms = all ? normLedger : normLedger.filter((norm) => sourceIds.has(norm.id));

  const years = [...new Set(normLedger.map(norm => norm.issued.match(/^\d{4}/)?.[0]).filter((value): value is string => Boolean(value)))].sort().reverse();
  const visibleNorms = norms.filter(norm => (!sourceType || norm.status === sourceType) && (!year || norm.issued.startsWith(year)) && matches(norm.title, norm.publisher, norm.useFor, norm.boundary));
  const count = tab === "risks" ? visibleRisks.length : visibleNorms.length;
  const clearFilters = () => { setQuery(""); setSourceType(""); setYear(""); setDomainFilter(null); };

  return (
    <div className="workspace-content knowledge-view">
      <section className="knowledge-intro panel">
        <div>
          <h1>查看每项判断的依据</h1>
          <p>
            每个问题都说明何时触发、为什么有风险、怎样保护、需要什么材料以及如何测试。
            你不需要逐项读完全部文件；打开具体问题时，平台显示相关的主要依据。全国与地方文件按实际适用条件分别核对，其他地区可借鉴的条款标为“借鉴与方法参考”，用于改进设计和测试，不据此认定当地法定义务。
          </p>
          <a className="home-detail-link knowledge-library-link" href="#/library">了解依据库与查阅全部文件 →</a>
        </div>
        <div className="knowledge-tabs">
          <button className={tab === "risks" ? "active" : ""} onClick={() => setTab("risks")}>风险矩阵 <b>{pool.length}</b></button>
          <button className={tab === "norms" ? "active" : ""} onClick={() => setTab("norms")}>规范依据 <b>{norms.length}</b></button>
        </div>
      </section>

      <NormReviewPanel project={project} onSave={onSave} />

      <div className="list-toolbar"><label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />显示完整依据库</label><span>{all ? "全部参考资料" : "仅显示与本项目清单相关的依据"}</span></div>
      <div className="knowledge-search panel">
        <label>搜索依据与检查项<input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="如：个人信息、NIST、删除" /></label>
        {tab === "norms" && <>
          <label>文件性质<select value={sourceType} onChange={event => setSourceType(event.target.value)}><option value="">全部性质</option>{statusOrder.map(status => <option key={status}>{status}</option>)}</select></label>
          <label>台账标注年份<select value={year} onChange={event => setYear(event.target.value)}><option value="">全部年份</option>{years.map(value => <option key={value}>{value}</option>)}</select></label>
        </>}
        <button className="secondary-button" onClick={clearFilters} disabled={!query && !sourceType && !year && !domainFilter}>清除筛选</button>
        <span role="status">找到 {count} 项{all ? "" : " · 本项目范围"}</span>
      </div>
      {tab === "norms" && <p className="norm-footnote">搜索覆盖台账摘要，不检索文件全文；年份按台账标注筛选，可能是发布或施行年份，不表示适用性判断。</p>}
      {!count && <div className="knowledge-empty panel"><strong>当前范围内没有匹配项</strong><p>可减少关键词或清除筛选。{!all && "也可以勾选“显示完整依据库”扩大查找范围。"}</p></div>}
      {tab === "risks" && (
        <>
          <div className="domain-filter">
            <button className={!domainFilter ? "active" : ""} onClick={() => setDomainFilter(null)}>全部领域</button>
            {riskDomains.map((domain) => (
              <button key={domain.id} className={domainFilter === domain.id ? "active" : ""} onClick={() => setDomainFilter(domain.id)}>
                {domain.name}
              </button>
            ))}
          </div>
          <section className="risk-table panel">
            <div className="risk-table-head"><span>影响领域</span><span>需要注意的问题</span><span>何时需要检查</span><span>至少要做什么</span><span>参考程度</span><span>主要依据</span></div>
            {visibleRisks.map((risk) => (
              <button key={risk.id} className="risk-row" onClick={() => onOpenRisk(risk.id)}>
                <span className="risk-row-id"><b>{risk.domainName}</b></span>
                <span className="risk-row-name"><strong>{risk.name}</strong><small>{humanizeInternalReferences(risk.mechanism)}</small></span>
                <span className="risk-row-trigger">{humanizeInternalReferences(risk.trigger)}</span>
                <span className="risk-row-controls">{humanizeInternalReferences(risk.minimumControls)}</span>
                <span className="risk-row-severity"><b>{severityLabel(risk.defaultSeverity)}</b></span>
                <span className="risk-row-sources">{resolveRiskSources(risk).slice(0, 2).map((norm) => <em key={norm.id}>{norm.publisher}</em>)}</span>
              </button>
            ))}
          </section>
        </>
      )}

      {tab === "norms" && (
        <section className="norm-list">
          {statusOrder.map((status) => {
            const group = visibleNorms.filter((norm) => norm.status === status);
            if (!group.length) return null;
            return (
              <div key={status} className="norm-group panel">
                <div className="panel-head"><div><strong>{status}</strong></div><span>{group.length}项</span></div>
                {group.map((norm) => (
                  <a className="norm-row" key={norm.id} href={norm.url} target="_blank" rel="noreferrer">
                    <span className="norm-title"><strong>{norm.title}</strong><small>{norm.publisher} · {norm.published || norm.issued}{norm.documentNumber ? ` · ${norm.documentNumber}` : ""}</small><small>{normForceLabel(norm.force)} · {norm.verification === "full_text" ? "已核验相关正文" : norm.verification === "metadata" ? "仅核验官方信息" : "待核验"} · {norm.verifiedAt ? `核验于 ${norm.verifiedAt}` : "核验日期未记录"}</small>{(norm.effectiveFrom || norm.lifecycle === "draft" || norm.lifecycle === "upcoming") && <small>{norm.lifecycle === "draft" ? "仍在制定，未作为现行义务" : norm.lifecycle === "upcoming" ? `尚未施行${norm.effectiveFrom ? ` · 施行日期 ${norm.effectiveFrom}` : ""}` : `施行日期 ${norm.effectiveFrom}`}{norm.effectiveUntil ? ` · 至 ${norm.effectiveUntil}` : ""}</small>}</span>
                    <span className="norm-use">{norm.useFor}{applicabilityByNorm.has(norm.id) && <small>本项目：{applicabilityByNorm.get(norm.id)}</small>}</span>
                    <span className="norm-boundary">{norm.boundary}</span>
                  </a>
                ))}
              </div>
            );
          })}
          <p className="norm-footnote">每份文件分别标注效力、核验状态与日期；境外法律仅在相应地域或域外适用条件满足时考虑；标准草案与制订计划不作为强制结论依据；法规、标准、模型或用途发生实质变化时应重新核验。</p>
        </section>
      )}
    </div>
  );
}
