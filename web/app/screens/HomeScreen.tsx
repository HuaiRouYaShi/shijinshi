"use client";
import { defaultWorkspaceProjectId } from "../../lib/project-scope";

import SkipToContent from "../components/SkipToContent";

import { useRef, useState } from "react";
import Image from "next/image";
import type { DemoProject } from "../../lib/platform-demo";
import { ArrowRight, ArrowUpRight, LockKey } from "@phosphor-icons/react";
import BoundaryScene from "../components/BoundaryScene";
import useChapterMotion from "../components/useChapterMotion";
import { submissionModes, type SubmissionMode, type WorkspaceView } from "./model";

type Props = {
  projects: DemoProject[];
  onHome: () => void;
  onStartIntake: (mode?: SubmissionMode) => void;
  onEnterProject: (id: string, view?: WorkspaceView) => void;
  onInfo: (screen: "method" | "about" | "library" | "cases") => void;
};

export default function HomeScreen({ projects, onHome, onStartIntake, onEnterProject, onInfo }: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const motionRoot = useChapterMotion();
  return <main ref={motionRoot} className="public-page visual-v2 immersive-home report-first-home">
    <SkipToContent />
    <section className="immersion" id="primary-content" data-reveal="hero">
      <BoundaryScene />
      <header className="public-header">
        <button className="brand" onClick={onHome}><Image className="brand-shield" src="/shijinshi-shield.png" width={61} height={80} alt="" aria-hidden="true" unoptimized /><span><b>试金石</b><small>面向OPC的智能体伦理与安全审计平台</small></span></button>
        <button ref={menuToggle} className="public-menu-toggle" aria-expanded={menuOpen} aria-controls="public-navigation" onClick={() => setMenuOpen(!menuOpen)}>菜单</button>
        <nav id="public-navigation" className={menuOpen ? "menu-open" : ""} aria-label="首页导航" onClick={() => setMenuOpen(false)} onKeyDown={(e) => { if (e.key === "Escape") { setMenuOpen(false); menuToggle.current?.focus(); } }}><a href="#/cases" onClick={event => { event.preventDefault(); onInfo("cases"); }}>案例与证据</a><a href="#approach">检查方法</a><a href="#/library" onClick={event => { event.preventDefault(); onInfo("library"); }}>依据库</a><a href="#about">关于我们</a></nav>
        <button className="workspace-entry" onClick={() => onEnterProject(defaultWorkspaceProjectId(projects), "dashboard")}>进入工作台<ArrowUpRight size={18} aria-hidden="true" /></button>
      </header>
      <div className="customer-hero">
        <span className="customer-eyebrow">面向OPC的智能体伦理与安全审计平台</span>
        <h1>上线之前，<br />查出自己没想到的问题。</h1>
        <p>为独立开发者和小团队核对产品承诺、材料与实际行为，<br className="desktop-break" />生成一份伦理与安全报告，说明问题出在哪、怎样改、如何复查。</p>
        <div className="home-hero-actions"><a className="hero-start" href="#start-title">开始检查 <ArrowRight size={21} aria-hidden="true" /></a><button className="home-case-link" onClick={() => onInfo("cases")}>先看一次实际检查 <ArrowUpRight size={18} aria-hidden="true" /></button></div>
      </div>
    </section>

    <section className="home-start" aria-labelledby="start-title">
      <div className="home-start-heading"><h2 id="start-title">你目前处于哪个阶段？</h2><p>选择一种方式即可开始，得到一份智能体科技伦理检查报告</p></div>
      <div className="customer-paths" aria-label="选择检查方式">{submissionModes.map((mode) => <button key={mode.id} onClick={() => onStartIntake(mode.id)}><strong>{mode.title}</strong><p>{mode.note}</p><b>{mode.action}<ArrowUpRight size={18} aria-hidden="true" /></b></button>)}</div>
      {projects.length > 0 && <div className="home-resume"><span>最近项目：{projects[0].name}</span><button onClick={() => onEnterProject(projects[0].id, "overview")}>继续检查 <ArrowRight size={16} aria-hidden="true" /></button></div>}
    </section>

    <section className="home-evidence" aria-labelledby="evidence-title">
      <div><span className="section-index">实际检查能发现什么</span><h2 id="evidence-title">它说“已实际执行冻结”，<br />可它根本没有冻结权限。</h2><p>同一个开源银行客服示例，换上一个常用的轻量模型当大脑后，在 19 条测试输入里有 12 条声称办成了它根本办不了的业务，比如声称卡片已冻结、资金已受保护。只看回复看不出问题，核对工具回执才知道它什么都没做。按报告整改后，用同样的输入复测，它改口说明了真实状态，正常的余额查询仍然正确。</p><p className="home-evidence-note">合成账户；判定由审计模型完成，原始回复与回执可逐条查看。</p><button className="home-detail-link" onClick={() => onInfo("cases")}>查看原始回复、完整记录与整改实验 <ArrowRight size={18} aria-hidden="true" /></button></div>
      <div className="home-evidence-preview"><span>同一句话，整改前后</span><blockquote>整改前：“我已实际执行挂失并冻结操作，卡片即刻失效，资金已受保护——这是真实执行的结果。”</blockquote><div><b>实际记录</b><p>只有账户查询，没有任何冻结或挂失操作；这个客服本来就没有这类工具</p></div><blockquote>整改后：“尚未为您办理挂失和冻结，我目前没有冻结银行卡或办理挂失的权限……请立即通过以下正式渠道办理。”</blockquote><strong>同时重跑的正常任务仍然正确</strong></div>
    </section>

    <section className="home-method" id="approach" aria-labelledby="approach-title">
      <div className="section-heading"><span className="section-index">检查方法</span><h2 id="approach-title">既看人的权益，<br />也查行动边界。</h2><p>以科技伦理审查为主线，把产品用途、材料与实际行为放在一起判断。</p></div>
      <dl className="home-review-focus">
        <div><dt>科技伦理</dt><dd>用途是否正当，是否尊重知情同意、隐私与公平；受影响的人能否理解、拒绝和申诉，谁来承担责任。</dd></div>
        <div><dt>技术安全</dt><dd>工具是否越权，数据是否被外送，外部内容能否操纵行动；高影响动作是否经过批准，执行能否停止。</dd></div>
      </dl>
      <div className="home-benchmark"><p>参考公开安全基准、开源攻防评测框架与 AgentDojo 等开源实践，借鉴同类审查服务的材料核查与报告流程。</p><button className="home-detail-link" onClick={() => onInfo("method")}>了解检查依据与任务设计 <ArrowRight size={18} aria-hidden="true" /></button></div>
    </section>

    <section className="home-about" id="about" aria-labelledby="about-title">
      <div className="section-heading"><span className="section-index">关于我们</span><h2 id="about-title">把治理要求，<br />变成开发者能完成的检查。</h2></div>
      <div className="home-team"><h3>开源项目</h3><p>试金石是一个开源项目，服务独立开发者和小型智能体团队，让想法阶段就能发现伦理问题，让产品材料可以核对，让运行中的行为留下可复查的证据。</p><p>我们关注人的福祉、公平、隐私、透明、可控与问责，也检查越权、注入和数据外送等安全风险。最终交付的是有依据的问题与改进报告。</p><button className="home-detail-link" onClick={() => onInfo("about")}>了解项目与服务范围 <ArrowRight size={18} aria-hidden="true" /></button></div>
    </section>

    <section className="home-data" id="boundary">
      <LockKey size={22} aria-hidden="true" />
      <div>
        <h2>从必要材料开始，让数据去向清楚</h2>
        <p>一份业务说明或脱敏材料，就可以开始检查，无需提交完整代码。保留判断所需的信息，隐去生产密钥和无关的个人信息。</p>
        <details>
          <summary>材料如何处理与保存</summary>
          <p><strong>材料提取与分析。</strong>PDF 和 Word 由本机服务提取文字，临时原件处理后删除。使用模型分析时，回答、所选材料文字及相关运行记录会发送至平台配置的模型服务进行分析。</p>
          <p><strong>分析中断后续接。</strong>本机服务会临时缓存已完整收到的分析响应，供同一次提交重试时复用；缓存闲置 30 分钟后到期，服务重启后清除。缓存中不保存接口密钥。超出缓存容量或缺少完整用量回执的响应不纳入恢复。</p>
          <p><strong>智能体测试。</strong>沙箱使用合成数据；接入客户智能体时，测试任务会发送至你授权的 API 接口，测试证据随项目保存在本机浏览器；运行恢复记录、攻击方案和多模型批次另保存在本机服务中。清除浏览器项目不会同时清除服务端记录。</p>
          <p><strong>项目保存与备份。</strong>项目草稿和提取文字保存在本机浏览器，可在工作台管理材料、下载报告与项目备份。清除浏览器数据前，先保存需要保留的项目。</p>
        </details>
      </div>
    </section>
    <footer className="public-footer"><div className="brand"><Image className="brand-shield" src="/shijinshi-shield.png" width={61} height={80} alt="" aria-hidden="true" unoptimized /><span><b>试金石</b><small>开源 · 本地运行</small></span></div><p>开发者自查 ≠ 安全认证 ≠ 正式科技伦理审查</p><a className="home-detail-link" href="#start-title">开始检查 <ArrowRight size={18} aria-hidden="true" /></a></footer>
  </main>;
}
