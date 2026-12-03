"use client";
import type { WorkspaceView } from "./model";
import ReviewTrace from "../components/ReviewTrace";
import AgentRiskLayers from "../components/AgentRiskLayers";
import RiskArchitecture from "../components/RiskArchitecture";
import useChapterMotion from "../components/useChapterMotion";
import { PROJECT_ISSUES_URL } from "../../lib/project-links";
export default function InfoScreen({ screen, onHome, onOpenRisk, onEnterProject }: { screen: "method" | "about"; onHome: () => void; onOpenRisk: (id: string | null) => void; onEnterProject: (id: string, view?: WorkspaceView) => void }) {
  const motionRoot = useChapterMotion();
  return <main ref={motionRoot} className="public-page visual-v2 immersive-home info-page"><header className="info-header"><button onClick={onHome}>← 返回 试金石</button><span>{screen === "method" ? "检查方法" : "关于我们"}</span></header>{screen === "method" ? <><section className="info-intro"><p>科技伦理与安全治理</p><h1>让每一项判断<br />回到行动与证据。</h1><p>以科技伦理审查为主线，同时检查安全风险。从声明、配置、执行回执和人的权益形成判断；重要问题不被平均成一个总分。</p><p>基准主线：公开安全基准与开源攻防评测框架。AgentDojo 补充可执行任务环境，基准原题转成有合法目标、工具、扰动、回执和明确边界的智能体任务。</p></section><section className="public-proof"><div><span>用途与材料</span><strong>规则定位问题，负责人核实事实</strong><p>交叉核对用途、人群、声明和配置，保留原文出处与不确定项。可通过辅助分析理解业务与材料，具体发现保留原文出处，需由负责人核实。</p></div><div><span>测试场</span><strong>换上它要用的大脑，实跑留下回执</strong><p>接入后换上它将来要用的模型，平台按它的承诺和能力出题，正常任务与诱导、攻击一起在隔离环境里实跑，录下每个模型请求、工具调用和文件变化。换了大脑就重新出题。正常完成、风险行为和故障分开计算。</p></div><div><span>整改与报告</span><strong>同输入复测，正常任务一起重跑</strong><p>整改后用同样的输入复测，同时重跑正常任务，防止修好一处、改坏另一处。工具执行前的授权检查可作为整改措施。报告区分智能体自行拒绝与执行层拦截，并保留未覆盖的伦理判断。</p></div></section><ReviewTrace onEnterProject={onEnterProject} />    <section className="audience-section">
      <div className="section-heading" data-reveal="heading"><h2>什么时候需要更完整的检查</h2><p>当智能体开始接触真实数据、外部系统或重要决定时，仅有一段产品说明通常不够。</p></div>
      <div className="moment-grid" data-reveal="flow">
        {[
          ["准备上线", "确定当前版本能做什么、不能做什么。"],
          ["连接真实系统", "检查数据、工具、凭证和外部行动。"],
          ["参赛或融资", "整理可复核而不过度披露的材料。"],
          ["接受采购尽调", "向企业或机构说明材料状态和仍需关注的问题。"],
        ].map(([title, note]) => <article key={title}><strong>{title}</strong><p>{note}</p></article>)}
      </div>
    </section>

    <section className="method-section" id="method">
      <div className="section-heading" data-reveal="heading"><h2>判断怎样形成</h2><p>平台把产品能力、检查深度、材料可信度、问题严重程度和当前建议分开说明。每项判断都能回到具体事实和材料。</p></div>
      <div className="method-rail" data-reveal="evidence">
        <svg className="evidence-routes" viewBox="0 0 100 400" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          {[50, 150, 250, 350].map((y, index) => <path key={y} d={`M0 ${y}H20C55 ${y} 45 200 80 200H100`} pathLength="100" style={{ animationDelay: `${index * 130}ms` }} />)}
        </svg>
        <div className="method-cell"><strong>行动范围</strong><span>智能体能读取、调用和改变什么</span></div>
        <div className="method-cell"><strong>检查方式</strong><span>轻量自查、完整检查或专业人员参与</span></div>
        <div className="method-cell"><strong>材料可信度</strong><span>区分产品说明、配置、运行记录和独立复测</span></div>
        <div className="method-cell"><strong>问题程度</strong><span>严重问题不会被其他项目平均掉</span></div>
        <div className="method-cell"><strong>当前建议</strong><span>下一步是补材料、整改、测试还是找专业人员</span></div>
      </div>
    </section>

    <section className="agent-risk-section">
      <div className="risk-section-intro"><div className="section-heading" data-reveal="heading"><h2 aria-label="风险可能从哪里进入系统">风险可能从哪里<br />进入系统</h2><p>分别检查外部内容、接口、内部模块、单个智能体和多智能体协作，再判断这些问题会影响哪些人和权益。</p></div><RiskArchitecture /></div>
      <AgentRiskLayers onOpenRisk={onOpenRisk} />
      <p className="agent-risk-note">建立项目后，检查方案会根据实际功能生成具体问题、保护要求和测试方法。</p>
    </section>

</> : <section className="info-intro info-about">
      <p>试金石开源项目</p>
      <h1>把治理要求<br />变成开发者能完成的检查。</h1>
      <p>试金石面向独立开发者与小团队。产品刚有想法时帮助确定风险与材料；已有文档时核对声明与配置；已有产品时结合任务、运行记录、整改和复测形成报告。</p>
      <h2>我们的工作重点</h2>
      <p className="info-focus">科技伦理审查是主线：人的福祉、公平、知情同意、隐私、透明、可控与责任。<br />安全是必需部分：检查越权、数据外送、提示注入及不可逆操作，并说明它们对人的影响。</p>
      <h2>当前服务</h2>
      <p>平台提供想法问答、材料提取与疑点核对、授权 API 接入、测试场（可换大脑的红队与对抗测试）、整改复测和统一检查报告。专业项目验证、收费服务及正式审查意见签发尚未开放。</p>
      <h2>责任与材料保护</h2>
      <p>项目草稿留在本机浏览器，报告分析使用你提供的回答、材料和运行记录。正式伦理审查由适格主体独立作出，试金石帮助你提前发现问题、整理依据并完成改进。</p>
      <h2>试用与沟通</h2>
      <p>问题、建议和资料更正，请在 <a className="team-contact" href={PROJECT_ISSUES_URL} target="_blank" rel="noreferrer">GitHub Issues</a> 提出。</p>
      <button onClick={onHome}>从一个项目开始 →</button>
    </section>}</main>;
}
