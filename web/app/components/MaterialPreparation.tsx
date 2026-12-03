"use client";
import type { ModelReviewRecord } from '../../lib/model-review';
import { materialRequirements, materialStatusLabels, materialOutline } from '../../lib/material-requirements';
import EvidenceQuote from './EvidenceQuote';
import './material-preparation.css';

export function MaterialPreparationGuide() {
  return <section className="material-preparation" aria-label="材料准备指引">
    <h3>按国家规定准备，已有一份也能开始</h3>
    <p>国家办法列出以下三类主要申请材料。先提交已有内容，平台会核对覆盖情况并给出补充建议；同一份文件可以包含多类内容。</p>
    {materialRequirements.filter(r => r.group === 'core').map((r, i) => <details key={r.id}>
      <summary><span className="material-guide-number" aria-hidden="true">0{i + 1}</span><strong>{r.title}</strong></summary>
      <div className="material-preparation-detail"><p>{r.content}</p><p>{r.help}</p>
        <div className="material-guide-links"><a href={r.source.url} target="_blank" rel="noreferrer">查看依据 · {r.article} ↗</a><a href={'data:text/plain;charset=utf-8,' + encodeURIComponent(materialOutline(r.id))} download={r.title + '-填写提纲.txt'}>下载填写提纲 ↓</a></div>
      </div>
    </details>)}
    <details><summary><span className="material-guide-number" aria-hidden="true">04</span><strong>其他材料</strong></summary><div className="material-preparation-detail">
      <p>可补充知情同意、数据来源、利益冲突等说明，以及配置、权限、测试计划或测试记录。平台结合项目情况判断适用要求，不要求人人提交同一套附件。</p>
      <p>公开参考资料请保留来源和版本，并说明是否已用于你的项目。测试计划只说明准备怎么测，执行结果另行核对。</p>
      <a href={materialRequirements[3].source.url} target="_blank" rel="noreferrer">查看补充材料依据 · 第九条 ↗</a>
    </div></details>
    <p className="muted">这是一份预审准备指引。正式送审时，还需结合活动范围及受理机构的具体要求。</p>
  </section>;
}

export function MaterialPreparationResult({ record, historical = false }: { record: ModelReviewRecord; historical?: boolean }) {
  const review = record.materialPreparation;
  if (!review) return null;
  return <section className="material-preparation material-preparation-result" aria-label="材料准备核对结果">
    <h3>{historical ? '此前材料准备核对' : '材料准备与补充建议'}</h3>
    {historical && <p className="muted">以下保留原分析时的材料范围；当前材料或回答变化后需重新核对。</p>}
    <p>{review.scope}</p>
    {materialRequirements.map(r => {
      const check = review.checks.find(c => c.requirementId === r.id);
      if (!check) return null;
      return <details key={r.id}>
        <summary><strong>{r.title}</strong><span className="material-preparation-status">{materialStatusLabels[check.status]}</span></summary>
        <div className="material-preparation-detail"><p>{check.reason}</p><p><strong>下一步：</strong>{check.nextStep}</p>
          <a href={r.source.url} target="_blank" rel="noreferrer">要求来源 · {r.article} ↗</a>
          {check.citations.map((c, i) => <EvidenceQuote key={i} quote={c.quote} sourceText={record.evidence.find(e => e.id === c.evidenceId)?.text} title={(record.evidence.find(e => e.id === c.evidenceId)?.title || '提交材料') + (c.lineStart ? ' · 提取文本第 ' + c.lineStart + ' 行起' : '')} />)}
        </div>
      </details>;
    })}
    <p className="muted">核对的是本次材料内容，仍需结合业务复核。“已有内容支持”不表示措施已经执行或正式审查通过；缺项不计作已发生的违规。</p>
  </section>;
}
