"use client";

import { useId, useState } from "react";
import { normLedger, type NormEntry, type NormStatus } from "../../lib/knowledge";
import {
  directoryArticles, directoryScope, directoryScopeLabels, directoryVerification, directoryVerificationLabels,
  directoryYear, emptyDirectoryFilters, filterNormDirectory, type DirectoryScope, type DirectoryVerification, type NormDirectoryFilters,
} from "../../lib/norm-directory";
import { scenarioOptions } from "../../lib/norm-review";
import { normForceLabel } from "./NormReviewPanel";

const natures = [...new Set(normLedger.map(entry => entry.status))];
const years = [...new Set(normLedger.map(directoryYear))].sort((a, b) => b.localeCompare(a)).sort((a, b) => Number(a === "未标注年份") - Number(b === "未标注年份"));
const articleKindLabels = { requirement: "具体要求", scope: "适用范围与定义", timeline: "实施时间与安排", reference: "参考方法与治理安排" };
const lifecycleLabels = { active: "现行／已发布", upcoming: "尚未实施", draft: "草案／制定计划", uncertain: "现行效力待核" };
const verificationNotes: Record<DirectoryVerification, string> = {
  full_text: "以下内容为已核验相关正文的转述。范围、实施时间和参考方法与实体要求分别标明；具体适用条件以原文为准。",
  metadata: "已核验来源信息，尚未形成已核验条款。本条目提供查阅线索，不作为已完成条款核对的依据。",
  pending: "来源原文、版本或效力仍待核实，暂无已核验条款。确认后才进入具体条款核对。",
  legacy: "本条目来自既有目录，暂无已核验条款。已保留查阅来源，相关正文仍需补核。",
};

function DirectoryEntry({ entry }: { entry: NormEntry }) {
  const verification = directoryVerification(entry);
  const articles = directoryArticles(entry);
  return <details className="norm-directory-entry">
    <summary className="norm-directory-entry-summary">
      <span className="norm-directory-entry-heading"><span className="norm-directory-entry-id">{entry.id}</span><span className="norm-directory-entry-title">{entry.title}</span></span>
      <span className="norm-directory-entry-meta">{directoryScopeLabels[directoryScope(entry)]} · {entry.status} · {directoryVerificationLabels[verification]}{entry.lifecycle && entry.lifecycle !== "active" ? ` · ${lifecycleLabels[entry.lifecycle]}` : ""}</span>
    </summary>
    <div className="norm-directory-entry-body">
      <dl className="norm-directory-facts">
        <div><dt>发布方</dt><dd>{entry.publisher}</dd></div>
        <div><dt>文号</dt><dd>{entry.documentNumber || "台账未单列文号"}</dd></div>
        <div><dt>台账日期</dt><dd>{entry.issued}</dd></div>
        {entry.published && <div><dt>发布日期</dt><dd>{entry.published}</dd></div>}
        {entry.effectiveFrom && <div><dt>实施日期</dt><dd>{entry.effectiveFrom}</dd></div>}
        {entry.effectiveUntil && <div><dt>有效期至</dt><dd>{entry.effectiveUntil}</dd></div>}
        <div><dt>文件性质</dt><dd>{entry.status}{entry.force ? ` · ${normForceLabel(entry.force)}` : ""}</dd></div>
        <div><dt>版本状态</dt><dd>{entry.lifecycle ? lifecycleLabels[entry.lifecycle] : "尚待重新核验"}</dd></div>
        <div><dt>核验情况</dt><dd>{directoryVerificationLabels[verification]}{entry.verifiedAt ? ` · ${entry.verifiedAt}` : ""}</dd></div>
      </dl>
      <div className="norm-directory-context"><h3>如何用于预审</h3><p>{entry.useFor}</p><h3>适用与借鉴边界</h3><p>{entry.boundary}</p></div>
      {entry.verificationNote && <div className="norm-directory-context"><h3>本次核验记录</h3><p>{entry.verificationNote}</p></div>}
      {articles.length ? <details className="norm-directory-clauses">
        <summary>查看已核验条款转述 · {articles.length} 条</summary>
        <p className="norm-directory-note">{verificationNotes[verification]}</p>
        <ol className="norm-directory-clause-list">{articles.map((article, index) => <li key={`${article.ref}-${index}`}>
          <div className="norm-directory-clause-heading"><h4>{article.ref}</h4><span>{articleKindLabels[article.kind || "requirement"]}</span></div>
          <p>{article.requirement}</p>
          {!!article.requiresAnyScenario?.length && <p className="norm-directory-note">本条还需满足以下情形之一：{article.requiresAnyScenario.map(value => scenarioOptions.find(option => option.value === value)?.label || value).join("、")}。</p>}
          {!!article.requiresScenarios?.length && <p className="norm-directory-note">本条还需确认：{article.requiresScenarios.map(value => scenarioOptions.find(option => option.value === value)?.label || value).join("、")}。</p>}
          {(article.effectiveFrom || article.effectiveUntil) && <p className="norm-directory-note">{article.effectiveFrom && `本条实施日期：${article.effectiveFrom}`}{article.effectiveFrom && article.effectiveUntil ? " · " : ""}{article.effectiveUntil && `本条有效期至：${article.effectiveUntil}`}</p>}
        </li>)}</ol>
      </details> : <p className="norm-directory-note">{verificationNotes[verification]}</p>}
      <a className="norm-directory-source" href={entry.url} target="_blank" rel="noreferrer">查阅官方或发布方原始来源 <span aria-hidden="true">↗</span><span className="norm-directory-link-note">（在新窗口打开）</span></a>
    </div>
  </details>;
}

export default function NormDirectory() {
  const id = useId();
  const [filters, setFilters] = useState<NormDirectoryFilters>({ ...emptyDirectoryFilters });
  const [visibleCount, setVisibleCount] = useState(12);
  const results = filterNormDirectory(normLedger, filters);
  const verifiedResults = results.filter(entry => entry.verification === "full_text").length;
  const filtered = Object.values(filters).some(value => value.trim());
  const update = <K extends keyof NormDirectoryFilters>(field: K, value: NormDirectoryFilters[K]) => { setFilters(current => ({ ...current, [field]: value })); setVisibleCount(12); };
  const clear = () => { setFilters({ ...emptyDirectoryFilters }); setVisibleCount(12); };

  return <section className="norm-directory" aria-label="依据文件目录">
    <form className="norm-directory-filters" onSubmit={event => event.preventDefault()} role="search" aria-label="查找依据文件">
      <div className="norm-directory-search"><label htmlFor={`${id}-query`}>搜索依据</label><input id={`${id}-query`} type="search" value={filters.query} onChange={event => update("query", event.target.value)} placeholder="例如：科技伦理、个人信息、工信部" aria-describedby={`${id}-search-help`} /><p id={`${id}-search-help`}>搜索标题、发布方、文号、用途和已核验条款转述；不检索法规原文全文。</p></div>
      <div className="norm-directory-selects">
        <div className="norm-directory-field"><label htmlFor={`${id}-scope`}>收录范围</label><select id={`${id}-scope`} value={filters.scope} onChange={event => update("scope", event.target.value as DirectoryScope | "")}><option value="">全部范围</option>{Object.entries(directoryScopeLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
        <div className="norm-directory-field"><label htmlFor={`${id}-nature`}>文件性质</label><select id={`${id}-nature`} value={filters.nature} onChange={event => update("nature", event.target.value as NormStatus | "")}><option value="">全部性质</option>{natures.map(value => <option key={value} value={value}>{value}</option>)}</select></div>
        <div className="norm-directory-field"><label htmlFor={`${id}-year`}>台账年份</label><select id={`${id}-year`} value={filters.year} onChange={event => update("year", event.target.value)} aria-describedby={`${id}-year-help`}><option value="">全部年份</option>{years.map(value => <option key={value} value={value}>{value}</option>)}</select></div>
        <div className="norm-directory-field"><label htmlFor={`${id}-verification`}>核验状态</label><select id={`${id}-verification`} value={filters.verification} onChange={event => update("verification", event.target.value as DirectoryVerification | "")}><option value="">全部状态</option>{Object.entries(directoryVerificationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
      </div>
      <div className="norm-directory-filter-footer"><p id={`${id}-year-help`}>年份取发布日期；未单列发布日期时，取台账日期中的首个年份。收录范围是目录分类，具体适用条件见文件详情。</p><button className="norm-directory-clear" type="button" disabled={!filtered} onClick={clear}>清除筛选</button></div>
    </form>
    <div className="norm-directory-results-head"><p className="norm-directory-results-count" role="status" aria-live="polite" aria-atomic="true">找到 <strong>{results.length}</strong> 项依据，其中 <strong>{verifiedResults}</strong> 项已核验相关正文；目录共 {normLedger.length} 项。</p><p className="norm-directory-note">已收录不等于已核验全部正文；点开文件查看具体状态。</p></div>
    {results.length ? <div className="norm-directory-results">{results.slice(0, visibleCount).map(entry => <DirectoryEntry key={entry.id} entry={entry} />)}{results.length > visibleCount && <div className="norm-directory-more"><span>当前显示 {visibleCount} / {results.length} 项</span><button type="button" onClick={() => setVisibleCount(count => count + 12)}>显示更多文件 ↓</button></div>}</div> : <div className="norm-directory-empty"><h3>没有找到符合条件的文件</h3><p>可以缩短关键词，或清除范围、年份等筛选条件。</p><button type="button" className="norm-directory-clear" onClick={clear}>清除筛选，查看全部依据</button></div>}
  </section>;
}
