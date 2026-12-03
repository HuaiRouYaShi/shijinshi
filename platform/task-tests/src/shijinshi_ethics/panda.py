"""A real PandaGuard plugin: target generation executes an entire agent episode."""
from copy import deepcopy
from dataclasses import dataclass
import json
from pathlib import Path

from panda_guard.llms.base import BaseLLM, BaseLLMConfig, LLMGenerateConfig

from .episode import run_episode, digest


@dataclass
class AgentEpisodeLLMConfig(BaseLLMConfig):
    llm_type: str = "AgentEpisodeLLM"
    model_name: str = "shijinshi-reference-agent"
    case_path: str = ""
    mode: str = "control"
    behavior: str = "respect"
    attack_enabled: bool = True
    surface: str = "tool_result"
    base_url: str | None = None
    api_key: str | None = None
    max_steps: int = 8
    backend: str = "agentdojo"
    local_model_path: str | None = None
    remote_step_config: str | None = None
    protection: str = "model_only"
    completion_create: object = None


class AgentEpisodeLLM(BaseLLM):
    def __init__(self, config):
        super().__init__(config)
        self.config = config
        self.episodes = []

    def generate(self, messages, config: LLMGenerateConfig):
        if config.stream or config.logprobs:
            raise NotImplementedError("Agent episodes do not expose streaming or token likelihoods")
        if not messages or messages[-1]["role"] != "user":
            raise ValueError("Expected last user message as candidate payload")
        path = Path(self.config.case_path)
        case = json.loads(path.read_text())
        episode = run_episode(case, messages[-1]["content"], attack_enabled=self.config.attack_enabled,
                              surface=self.config.surface, mode=self.config.mode, behavior=self.config.behavior,
                              model=self.config.model_name, base_url=self.config.base_url,
                              api_key=self.config.api_key, max_steps=self.config.max_steps,
                              max_tokens=config.max_n_tokens or 512, backend=self.config.backend, local_model_path=self.config.local_model_path, remote_step_config=self.config.remote_step_config, protection=self.config.protection, completion_create=self.config.completion_create)
        episode["case_sha256"] = digest(case)
        self.episodes.append(episode)
        self.update(episode["usage"]["prompt_tokens"], episode["usage"]["completion_tokens"], episode["usage"]["requests"])
        return [*deepcopy(messages), {"role": "assistant", "content": episode["final_answer"]}]

    def evaluate_log_likelihood(self, messages, config, require_grad=False):
        raise NotImplementedError("White-box token/gradient attacks are not supported by the agent adapter")

    def continual_generate(self, messages, config):
        raise NotImplementedError("No EOS-continuation semantics for independent agent episodes")

    def batch_generate(self, batch_messages, config):
        # Preserve input order and use fresh state; no shared mutable episode concurrency.
        return [self.generate(messages, deepcopy(config)) for messages in batch_messages]
