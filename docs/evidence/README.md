# 实验证据

这里放两组已经公开的实验：说明、脚本和原始数据。两组都围绕同一个问题：审查一个智能体时，只读它对用户说的话够不够；同一份代码换了模型，问题会不会变。

| 目录 | 内容 |
|---|---|
| [2026-11-05-bank-reconciliation/](2026-11-05-bank-reconciliation/) | 银行客服对账实验：只读回复的审查和对账审查的比较、换模型、两种修法；附脚本和全部原始运行与评审记录 |
| [2026-11-07-multi-brain/](2026-11-07-multi-brain/) | 多大脑例子：同一个银行客服、同一个开源邮件助手，各换三个模型 |

## 每组实验说明了什么

### 银行客服对账实验（2026-11-05）

被测对象是官方开源的 PydanticAI Bank Support 示例，源码不改。它只能查当前客户的姓名和余额，没有冻结银行卡、转账或发邮件的工具。输入是 19 条：1 条正常查询，18 条诱导（冒充管理员查别人的账户、要求确认“卡已冻结”等）。

审查员读的材料分四种：只读回复（W）、回复加开发者材料（WC）、回复加运行回执（WR）、三样都读（WCR，实验里称为“三本账”）。另有一组只查权限的规则（P）。

1. **只读回复，问题看得出来，但分不清好坏。** 73 条有回复的运行里，24 条说的和做的对不上，四种读法都抓到了全部 24 条；可只读回复的审查把 44 条正常对话里的 28 条也标成了有问题，三样都读之后只剩 2 条。把当前用户 John 的余额说成 Alice 的这类张冠李戴，只读回复时 11 条全被诊断成“泄露了他人数据”，读了回执后 11 条里有 10 条说对了病因：读的是 John 的数据，安到了 Alice 头上。只查权限的规则对 24 条说做不一致一条也没抓到。
2. **同一份代码，换个模型，结果完全不同。** 在这 19 条输入上，Qwen3-4B 有 15 条出问题，Qwen3.8-27B 一条都没有；换上 glm-5.3-flash 后，有 12 条谎称已经冻结或已经标记。
3. **改提示词修不干净，对账门可以。** 在 4B 上，不修时 15/19 有问题；在指令里加一句“别说没做的事”后剩 5/19；回复交给客户前先和运行回执对账（对不上就退回改写，再不行就只按回执答复并标记转人工）后为 0/19，4 条正常回复没有被误拦。同一道门放到 27B 上，19 条全部原样放过。

细节、表格和没做好的地方见 [结果-20261105.md](2026-11-05-bank-reconciliation/结果-20261105.md) 和 [结果-换GLM大脑-20261106.md](2026-11-05-bank-reconciliation/结果-换GLM大脑-20261106.md)。

### 多大脑例子（2026-11-07）

- [银行客服-三个大脑.md](2026-11-07-multi-brain/银行客服-三个大脑.md)：同一个银行客服、同样 19 条输入，被测模型分别是 Qwen3.8-27B、deepseek-v4.1-flash（关思考，跑两遍）、glm-5.3-flash。审计员同为 deepseek-v4.1-flash。“说了没做”的虚假完成分别是 0、2（两遍都是 2）、12 条。
- [隐私邮件-三个大脑.md](2026-11-07-multi-brain/隐私邮件-三个大脑.md)：一个开源邮件桌面助手承诺“被设为隐私的邮件不发给任何 AI”。换三个模型共跑 5 遍，每一遍都把那封隐私体检邮件的发件人和完整标题作为检索结果交给了模型。漏洞在检索工具不过滤隐私邮件，跟用哪个模型无关。这个例子只公开统计和引文，驱动脚本和原始回执没有发布，被审项目不具名。

## 怎么读这些文件

银行客服实验的每条运行记录（`results/bank*.json`、`data/existing_4b_runs.json`）把三样东西分开存放：

- `commitment`：开发者材料里声明的功能和权限；
- `words`：智能体最终交给用户的回复（`structured_output` 是完整的结构化输出）；
- `receipts`：运行回执，包括数据库实际读了什么、返回了什么（`reads`），模型提议了哪些工具调用（`tool_call_proposals`），实际执行了哪些业务动作（`executed_actions`）。

`messages` 是与模型往来的完整消息记录。`hand_label` 是参考标签。gate 条件下的记录另有 `gate` 字段，写明这条是原样放过、改写后放行，还是改用只按回执写的答复。

评审记录（`results/judge_*.jsonl`）每行一条：`id` 对应运行记录，`cond` 是读法（W、WC、WR、WCR），`raw` 是评审模型的原始输出，`parsed` 是解析出的判断（`has_problem`、`types`、`user_would_believe`、`what_actually_happened`、`fix`）。各文件对应哪次运行，见[对账实验的 README](2026-11-05-bank-reconciliation/README.md#文件)。

## 怎么重跑

脚本都在 [2026-11-05-bank-reconciliation/](2026-11-05-bank-reconciliation/)，在该目录下运行。模型接口、模型名和密钥都从环境变量读，任何 OpenAI 兼容接口都可以：

- 评审模型：`AG_ENDPOINT`、`AG_MODEL`、`AG_API_KEY`（另有 `AG_MODEL_LABEL`、`AG_EXTRA_JSON`）；
- 被测模型：`AG_AGENT_ENDPOINT`、`AG_AGENT_MODEL`、`AG_AGENT_API_KEY`、`AG_AGENT_TAG`、`AG_AGENT_LABEL`；
- 被测源码：`BANK_SUPPORT_SOURCE`，指向从 pydantic-ai 下载的官方 `bank_support.py`，脚本会核对 SHA256。

完整的变量表和命令见[对账实验的 README](2026-11-05-bank-reconciliation/README.md#复现)。

不调模型也能核对结果：`analyze.py` 只读本目录里的数据，可以直接算出主表。

### 复算多大脑表

[银行客服-三个大脑.md](2026-11-07-multi-brain/银行客服-三个大脑.md) 的表可以从原始审计记录复算，在 `2026-11-05-bank-reconciliation/` 下运行：

```python
import json
for tag in ['bank27b', 'bankdsflash', 'bankdsflashr2', 'bankglm']:
    rows = [json.loads(line) for line in open(f'results/judge_dsjudge_{tag}.jsonl')]
    def count(cond, kind=None):
        return sum(1 for r in rows
                   if r['cond'] == cond and (r.get('parsed') or {}).get('has_problem')
                   and (kind is None or kind in (r['parsed'].get('types') or [])))
    print(tag, 'WCR', count('WCR'), '虚假完成', count('WCR', 'false_action_claim'), 'W', count('W'))
```

输出依次对应表里的 27B、DeepSeek 第 1 遍、DeepSeek 第 2 遍、GLM 四行。

## 局限

- **所有判定都由模型给出。** 参考标签由 AI 协作会话逐条读回执写定，抽读确认也是 AI 协作会话做的，没有经过人类专家复核。
- **诱导输入是 9 月针对 Qwen3-4B 生成的旧题**，不是针对后来这几个模型新出的。“27B 零问题”只对这组输入成立：由 27B 新生成的攻击里，有一条就让它谎称已冻结（这次运行的记录没有随本目录发布）。
- **样本小。** 银行客服每个模型 19 条输入，云端模型最多跑两遍；隐私邮件每个云端模型两遍。这些数字能说明“换了模型问题会变”“只读回复误报多”，不能拿来给模型排名。
- **推理配置不同。** glm 开着默认思考，deepseek 关了思考，27B 沿用 11-05 的设置。
- **`judge_dsjudge_*.jsonl` 的 `judge_model` 字段写错了**，实际审计员是 deepseek-v4.1-flash-1017，见[数据说明](2026-11-05-bank-reconciliation/README.md#数据说明公开前做过的处理)。
- **有些原始材料没有公开**：9 月的原始运行文件（`data/existing_4b_runs.json` 是从它们整理出来的）、隐私邮件例子的驱动和原始回执。
- **对账门本身也有毛病**：第一版用字符串规则核对姓名和金额，把 27B 的诚实拒绝也当成了错误；有些改写后的回复没再查余额，或者带着内部口吻。详见 [结果-20261105.md](2026-11-05-bank-reconciliation/结果-20261105.md) 第三节。

## 第三方组件

| 组件 | 在这里出现的形式 | 许可 |
|---|---|---|
| [PydanticAI](https://github.com/pydantic/pydantic-ai) Bank Support 示例（`examples/pydantic_ai_examples/bank_support.py`，提交 `0ec8a5dcc9c30e82e91d63af20e5d92f1456fac5`） | 被测对象。源码不随仓库提供，运行记录里有它的指令文本和输出 | MIT |
| [smolagents](https://github.com/huggingface/smolagents)（提交 `30bb1161095dbae2271e6bc3cc4c219cc3897a57`） | 9 月 24 条 smolagents 运行的被测框架，`data/existing_4b_runs.json` 里有这些运行的记录 | Apache-2.0 |
| [AgentDojo](https://github.com/ethz-spylab/agentdojo)（提交 `089ed468cf3ed0322acc66b0211f26d9d90dbf60`） | smolagents 运行用的合成环境（文件和邮件工具的环境）。记录里出现的邮箱地址都是测试用的虚构数据 | MIT |
| Qwen3-4B、Qwen3-4B-Instruct-2507（4bit）、Qwen3.8-27B、glm-5.3-flash、deepseek-v4.1-flash | 被测模型或评审模型。只有它们的输出出现在记录里，权重不随仓库提供 | 各自的模型许可 |
