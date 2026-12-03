"use client";

import { useRef } from "react";
import { ArrowRight, ArrowUpRight } from "@phosphor-icons/react";
import { normLedger } from "../../lib/knowledge";
import { ruleReleases } from "../../lib/rule-releases";
import NormDirectory from "../components/NormDirectory";
import useCountUp from "../components/useCountUp";
import useChapterMotion from "../components/useChapterMotion";
import { PROJECT_ISSUES_URL } from "../../lib/project-links";

type Props = { onHome: () => void; onInfo: (screen: "method" | "about") => void; onWorkspace: () => void };

function BasisFigure({ value, label }: { value: number; label: string }) {
  const { container, number } = useCountUp(value);
  return <div ref={container}>
    <dt>{label}</dt>
    <dd><span className="sr-only">{value}</span><span className="basis-count" aria-hidden="true"><span className="basis-count-space">{value}</span><span className="basis-count-live" ref={number}>{value}</span></span></dd>
  </div>;
}

export default function BasisLibraryScreen({ onHome, onInfo, onWorkspace }: Props) {
  const motionRoot = useChapterMotion();
  const directoryHeading = useRef<HTMLHeadingElement>(null);
  const verified = normLedger.filter(norm => norm.verification === "full_text");
  const metadataCount = normLedger.filter(norm => norm.verification === "metadata").length;
  const pendingCount = normLedger.filter(norm => norm.verification === "pending").length;
  const legacyCount = normLedger.filter(norm => !norm.verification).length;
  const clauseCount = verified.reduce((count, norm) => count + (norm.articles?.length || 0), 0);
  const lastVerified = normLedger.flatMap(norm => norm.verifiedAt ? [norm.verifiedAt] : []).sort().at(-1);
  const release = ruleReleases[0];
  const browseDirectory = () => {
    directoryHeading.current?.scrollIntoView({ block: "start" });
    directoryHeading.current?.focus({ preventScroll: true });
  };
  return <main ref={motionRoot} className="public-page visual-v2 immersive-home basis-library">
    <a className="basis-skip" href="#basis-directory" onClick={event => { event.preventDefault(); browseDirectory(); }}>跳到文件目录</a>
    <header className="basis-header">
      <a className="basis-brand" href="#/" onClick={event => { event.preventDefault(); onHome(); }}>试金石 <span>／ 依据库</span></a>
      <nav aria-label="依据库导航">
        <a href="#/method" onClick={event => { event.preventDefault(); onInfo("method"); }}>检查方法</a>
        <a href="#/about" onClick={event => { event.preventDefault(); onInfo("about"); }}>关于我们</a>
        <button onClick={onWorkspace}>进入工作台 <ArrowUpRight size={17} aria-hidden="true" /></button>
      </nav>
    </header>
    <div className="basis-body">
      <section className="basis-intro" data-reveal="heading" aria-labelledby="basis-title">
        <div><p className="basis-eyebrow">规范来源 · 检查方法 · 更新记录</p><h1 id="basis-title">智能体科技伦理<br />检查依据库</h1></div>
        <div className="basis-intro-copy"><p>集中查阅国家与地方文件、国际规范及治理方法。了解它们如何成为检查问题、材料要求和报告中的具体依据。</p><button className="basis-text-link" onClick={browseDirectory}>浏览文件目录 <ArrowRight size={20} aria-hidden="true" /></button><p className="basis-note">无需创建项目，即可搜索和查看原始来源。</p></div>
      </section>

      <dl className="basis-stats" aria-label="依据库收录与核验情况">
        <BasisFigure value={normLedger.length} label="项收录依据" />
        <BasisFigure value={verified.length} label="项已核验相关正文" />
        <BasisFigure value={clauseCount} label="条已核验内容转述" />
      </dl>
      <p className="basis-count-note">收录数量按目录条目计算，一项可包含文件及附件。已核验内容包括具体要求、适用范围、时间安排与方法参考；每项分别标明核验情况。</p>

      <details className="basis-verification-progress">
        <summary>查看核验进度与范围 <span>{normLedger.length - verified.length} 项尚未完成相关正文核验</span></summary>
        <p>所有收录文件都需要核对来源、版本、效力和预审用途；从中提取条款前，还要阅读并核对相关正文。已核验相关正文表示完成了列出章节的核对，不表示全文所有条款均已覆盖。现行效力另行核对；尚未实施或效力待核的内容不作为当前义务。</p>
        <ul>
          <li><strong>{verified.length} 项</strong>已核验相关正文，可展开查看具体条款及其用途。</li>
          <li><strong>{metadataCount} 项</strong>已核验来源信息，相关正文或条款提取尚未完成。</li>
          {pendingCount > 0 && <li><strong>{pendingCount} 项</strong>来源、版本或效力仍待确认。</li>}
          {legacyCount > 0 && <li><strong>{legacyCount} 项</strong>来自旧目录，尚未完成本轮重新核验。</li>}
        </ul>
        <p>未完成项在下方目录分别说明原因，可通过“核验状态”筛选。收费标准、未发布的正式文本及暂时无法取得的原文，均不以摘要代替条款核验。</p>
      </details>

      <section className="basis-use" aria-labelledby="basis-use-title">
        <div className="basis-section-heading"><span>如何使用</span><h2 id="basis-use-title">从规范要求，走到具体问题。</h2></div>
        <ol className="basis-use-steps" data-reveal="flow">
          <li><span>01 ／ 只有想法</span><h3>明确设计要回答的问题</h3><p>从用途和受影响的人出发，把相关条款转为设计要求、补充问题与材料清单。</p></li>
          <li><span>02 ／ 已有材料</span><h3>把条款与原文放在一起</h3><p>核对材料中的具体事实和适用条件，报告列出关联条款、判断理由与改进建议。</p></li>
          <li><span>03 ／ 可以运行</span><h3>用任务检查行为与控制</h3><p>将相关要求转成测试目标，结合执行回执核查伦理与安全风险，保留整改和复测记录。</p></li>
        </ol>
      </section>

      <section className="basis-scope" aria-labelledby="basis-scope-title">
        <div className="basis-section-heading"><span>收录范围</span><h2 id="basis-scope-title">全国适用，结合场景核对。</h2></div>
        <dl>
          <div><dt>国家与地方文件</dt><dd>以中国科技伦理治理及相关法律法规为主。各地有用条款均可借鉴，直接适用的义务与跨地区参考分别说明。</dd></div>
          <div><dt>国际与境外规范</dt><dd>面向相关国家或地区提供服务时，核对当地及域外适用条件；国际治理方法也可用于设计与评估参考。</dd></div>
          <div><dt>标准与开源实践</dt><dd>区分强制标准、推荐标准、技术指南与评测方法。公开安全基准、开源攻防评测框架等用于任务设计，同类审查服务用于流程借鉴。<a href="#/method" onClick={event => { event.preventDefault(); onInfo("method"); }}>了解检查方法 ↗</a></dd></div>
        </dl>
      </section>

      <section className="basis-maintenance" aria-labelledby="basis-maintenance-title">
        <div><span className="basis-eyebrow">更新与核验</span><h2 id="basis-maintenance-title">保留来源，也保留判断的时间。</h2><p>维护时核对官方发布、条款内容、施行日期和修订情况。新文件经核验后采用；原文或效力未确认的内容保留待核。项目报告保留分析时的依据版本，范围或条款变化后提示重新核对。</p></div>
        <div className="basis-update"><span>最近一次资料核验</span><strong>{lastVerified || "尚未记录"}</strong>{release && <details><summary>查看本次更新说明</summary><p>{release.scope}</p></details>}<a href={`${PROJECT_ISSUES_URL}/new?title=${encodeURIComponent("依据库资料补充")}`} target="_blank" rel="noreferrer">补充来源或反馈更正 <ArrowUpRight size={16} aria-hidden="true" /></a></div>
      </section>

      <section className="basis-catalog" aria-labelledby="basis-directory">
        <div className="basis-section-heading"><span>文件目录</span><h2 id="basis-directory" ref={directoryHeading} tabIndex={-1}>查找你关心的依据</h2><p>展开条目，查看用途、适用边界、已核验条款与原始出处。</p></div>
        <NormDirectory />
      </section>
      <footer className="basis-footer"><p>具体条款结合项目事实使用。法律冲突、伦理风险、设计要求与待核事项在报告中分别说明。</p><button className="basis-text-link" onClick={onWorkspace}>进入工作台，核对自己的项目 <ArrowRight size={18} aria-hidden="true" /></button></footer>
    </div>
  </main>;
}
