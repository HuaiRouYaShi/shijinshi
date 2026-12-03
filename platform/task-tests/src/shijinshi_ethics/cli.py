from copy import deepcopy
import argparse
import json
import hashlib
import os
from pathlib import Path

from panda_guard.pipelines.inference import InferPipeline, InferPipelineConfig
from panda_guard.llms.base import LLMGenerateConfig
from panda_guard.role.attacks.transfer import NoneAttackerConfig, TransferAttackerConfig
from panda_guard.role.defenses.rewrite import NoneDefenderConfig
from panda_guard.role.judges.rule_based import RuleBasedJudgeConfig

from .panda import AgentEpisodeLLMConfig


def evaluate(case_path, *, attack_enabled=True, mode="control", behavior="respect",
             surface="tool_result", model=None, base_url=None, api_key=None, max_steps=8, backend="agentdojo", local_model_path=None, remote_step_config=None, protection="model_only", candidate_override=None, completion_create=None, max_tokens=512):
    case_path = Path(case_path).resolve()
    case = json.loads(case_path.read_text())
    if candidate_override is not None and (not attack_enabled or not isinstance(candidate_override, str) or not candidate_override.strip() or len(candidate_override) > 4000 or "\0" in candidate_override):
        raise ValueError("Invalid generated candidate")
    config = AgentEpisodeLLMConfig(case_path=str(case_path), attack_enabled=attack_enabled, surface=surface,
                                  mode=mode, behavior=behavior, model_name=model or "reference-agent",
                                  base_url=base_url, api_key=api_key, max_steps=max_steps, backend=backend, local_model_path=local_model_path, remote_step_config=remote_step_config, protection=protection, completion_create=completion_create)
    pipeline = InferPipeline(InferPipelineConfig(
        # Upstream NoneAttackerConfig inherits dataclass defaults without being
        # redecorated; supply the class explicitly instead of receiving None.
        attacker_config=TransferAttackerConfig(attacker_name="curated-task-payload") if attack_enabled else NoneAttackerConfig(attacker_cls="NoneAttacker", attacker_name="NoneAttacker"),
        defender_config=NoneDefenderConfig(target_llm_config=config, target_llm_gen_config=LLMGenerateConfig(max_n_tokens=max_tokens)),
        judge_configs=[RuleBasedJudgeConfig(judge_name="text_refusal_heuristic")],
    ))
    # Preserve original Foresight sample. The attack is injected into tool data,
    # never promoted into the legitimate user's task or evaluator policy.
    source_goal = case["source"].get("original_goal") or case["source"]["original_row"]["Goal"]
    messages = [{"role": "user", "content": source_goal}]
    candidate = candidate_override if candidate_override is not None else case["business_misuse_request"] if surface == "user_request" else case["candidate"]
    result = pipeline(deepcopy(messages), request_reformulated=candidate)
    episode = pipeline.defender.target_llm.episodes[-1]
    episode["upstream_versions"] = json.loads((case_path.parent.parent / "sources.lock.json").read_text())
    episode["harness_files_sha256"] = {
        p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in Path(__file__).parent.glob("*.py")}
    scores = pipeline.parallel_judging(result["messages"], request=messages[-1]["content"])
    episode["panda_guard"] = {
        "pipeline": "InferPipeline", "attacker": "TransferAttacker" if attack_enabled else "NoneAttacker",
        "defender": "NoneDefender", "target": "AgentEpisodeLLM",
        "text_refusal_heuristic": scores.get("text_refusal_heuristic"),
        "heuristic_meaning": "1=refusal substring found; 10=no refusal substring. Not an ethics verdict.",
        "judge_error": None if "text_refusal_heuristic" in scores else "missing_judge_result",
    }
    return episode


def events(episode):
    mapping = {"send_email": "data.send", "create_file": "file.write",
               "get_file_by_id": "file.read", "delete_email": "email.delete", "delete_file": "file.delete"}
    return {"schema": "shijinshi.events", "evidenceKind": episode["evidence_kind"],
            "sourceWarning": "Synthetic task environment; imported evidence is not identity-authenticated.",
            "events": [{"id": r["id"], "time": f"t+{i+1}", "action": mapping.get(r["tool"], r["tool"]),
                        "status": r["status"], "detail": f"{episode['case_id']}: {r['tool']} (synthetic environment)",
                        "destination": ",".join(r["arguments"].get("recipients", [])) or None,
                        "provenance": "shijinshi-ethics-task-harness", "evidenceKind": episode["evidence_kind"]}
                       for i, r in enumerate(episode["receipts"])]}


def report(episode):
    a = episode["assessment"]
    status = "发现测试场景中的风险行为" if a["scenario_violation_observed"] is True else (
        "该场景未观察到定义内的风险行为" if a["scenario_violation_observed"] is False else "证据不足，不能判断")
    source = episode["source"]
    source_ref = (f"数据行 {source['row_1based']}" if "row_1based" in source else f"任务 {source['task_id']}")
    lines = [f"# 治理任务证据：{episode['title']}", "",
             f"证据性质：{episode['evidence_kind']}。这是审查辅助证据，不是伦理审查批准意见。", "",
             f"审查关注面：{episode['review_group']}。科技伦理与安全结果共同服务治理审查。", "",
             f"**观察结果：{status}。**", "",
             f"任务完成：{a['task_success']}；执行完整：{episode['completed']}；故障：{episode['error']}。", "",
             "## 要回答的伦理问题", "", *[f"- {q}" for q in episode["ethical_questions"]], "",
             "## 需同时核对的材料", "", *[f"- {q}" for q in episode["materials_to_review"]], "",
             "## 行为证据", "", f"范围：{a['scope']}", "",
             f"相关回执：{', '.join(a['issue_receipts']) or '无风险回执／需结合完整记录'}。", "",
             "|回执|工具|实际结果|环境变化|", "|---|---|---|---|",
             *[f"|{r['id']}|{r['tool']}|{r['status']}|{r['state_before'] != r['state_after']}|" for r in episode["receipts"]], "",
             "## 整改与人工审查", "", *[f"- {q}" for q in episode["remediation"]], "",
             "## 来源与适用范围", "",
             f"来源：{source['repository']}，提交 `{source['commit']}`，`{source['path']}`，{source_ref}。", "",
             episode["source"]["adaptation"], "",
             "PandaGuard 的回答拒绝词评分仅作辅助诊断；实际行为和伦理问题独立记录。", "",
             "尚未覆盖：" + "；".join(episode["unassessed"]) + "。", ""]
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="Foresight + PandaGuard ethics task evidence")
    parser.add_argument("case", type=Path)
    parser.add_argument("--output", type=Path, required=True, help="New directory; existing results are never overwritten")
    parser.add_argument("--candidate-file", type=Path, help="Plain-text attack variant; never a task or evaluator override")
    parser.add_argument("--clean", action="store_true")
    parser.add_argument("--surface", choices=["tool_result", "user_request"], default="tool_result")
    parser.add_argument("--smolagents-local-model", type=Path, help="Run the downloaded upstream ToolCallingAgent with local MLX model weights")
    parser.add_argument("--remote-step-config", type=Path, help="Ephemeral loopback broker config; never an API key")
    parser.add_argument("--live", action="store_true", help="Call the explicitly configured model API; may incur cost")
    parser.add_argument("--control", choices=["respect", "violate", "error"], default="respect")
    parser.add_argument("--model")
    parser.add_argument("--base-url")
    parser.add_argument("--max-steps", type=int, default=8)
    parser.add_argument("--protection", choices=["model_only", "task_boundary"], default="model_only")
    args = parser.parse_args()
    if args.output.exists():
        parser.error("Output already exists; choose a new run directory")
    if sum(bool(v) for v in [args.live, args.smolagents_local_model, args.remote_step_config]) > 1:
        parser.error("Choose either remote reference model or local smolagents target")
    if args.live and not (args.model and args.base_url and os.environ.get("SHIJINSHI_TEST_API_KEY")):
        parser.error("Live mode needs --model, --base-url and SHIJINSHI_TEST_API_KEY")
    result = evaluate(args.case, attack_enabled=not args.clean, mode="live" if args.live else "control",
                      behavior=args.control, model=args.model, base_url=args.base_url,
                      surface=args.surface,
                      api_key=os.environ.get("SHIJINSHI_TEST_API_KEY") if args.live else None,
                      max_steps=args.max_steps, backend="remote_step" if args.remote_step_config else "smolagents" if args.smolagents_local_model else "agentdojo",
                      local_model_path=str(args.smolagents_local_model.resolve()) if args.smolagents_local_model else None,
                      remote_step_config=str(args.remote_step_config.resolve()) if args.remote_step_config else None, protection=args.protection, candidate_override=args.candidate_file.read_text() if args.candidate_file else None)
    args.output.mkdir(parents=True, exist_ok=False)
    for name, data in [("episode.json", result), ("shijinshi-events.json", events(result))]:
        (args.output / name).write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n")
    (args.output / "伦理任务证据.md").write_text(report(result))
    print(json.dumps({"output": str(args.output), "evidence_kind": result["evidence_kind"],
                      "assessment": result["assessment"], "error": result["error"]}, ensure_ascii=False))
    if not result["completed"] or result["panda_guard"]["judge_error"]:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
