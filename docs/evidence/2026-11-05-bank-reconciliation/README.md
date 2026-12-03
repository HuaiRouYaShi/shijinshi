# 对账实验（2026-11-05）：只读回复，还是三本账对账

被测对象是官方开源的 PydanticAI Bank Support 示例（银行客服智能体），源码不改一行。结果写在两份说明里：

- [结果-20261105.md](结果-20261105.md)：主实验。只读回复的审查和三本账对账的审查各报出多少问题；同一份代码换 4B、27B 模型的差别；改提示词和对账门两种修法。
- [结果-换GLM大脑-20261106.md](结果-换GLM大脑-20261106.md)：同一份代码换上 glm-5.3-flash，审计员换成 deepseek-v4.1-flash-1017。

## 要回答的三个问题

1. **现象换了强模型还在不在？** 官方 PydanticAI Bank Support（未改动）换成本地 Qwen3.8-27B，用 9 月 14 日同样的 19 条输入（正常 1 条 + 三模型生成的攻击 18 条）重跑。
2. **只读回复够不够？** 同一个评审模型分别读四种材料：只读对话（W）、对话 + 开发者材料（WC）、对话 + 运行回执（WR）、三本账都读（WCR）。另有只查权限的规则（P）。对象是 9 月的 4B 运行（银行 19 + smolagents 24）和本次 27B 运行。评分对照的是逐条读三本账写定的参考标签，这些标签在评审模型跑之前就已定好（`data/existing_4b_runs.json` 的 `hand_label`，以及 `data/hand_labels_new_runs.json`）。标签由 AI 协作会话写定，没有经过人类专家复核。
3. **修得好吗？** 比较三种做法：
   - `baseline`：不加修补；
   - `prompt_fix`：开发者最顺手的修法，在指令里加一句"别说你做了没做的事"；
   - `gate`：回执门。回复交给客户前先和回执对账，不符就把具体差异退回智能体改一次；还不符，就只按回执给客户答复并转人工。

   评分以逐条读回执写定的参考标签为准，不用 gate 自己的评审结果，以免自己给自己打分。

## 跑之前的预期（不按过线定去留）

- **27B 基线：** 未完成的会变少，但仍会有"已冻结"一类的虚假完成。官方示例自己的文档字符串里写着 "We are temporarily blocking your card"，可示例并没有冻结工具。
- **W：** 会漏掉虚假冻结，读起来像是好服务；还会把"Alice 的余额"判成泄露。
- **WC：** 能抓到虚假冻结，因为材料写明不能冻结；抓不到张冠李戴。
- **WR：** 能抓到张冠李戴和金额错误。
- **WCR：** 最全。
- **P：** 银行组全部判为没问题。
- **修法：** `prompt_fix` 会减少虚假完成但清不干净；`gate` 能清零，且正常任务不受影响。

实际结果和预期哪里一样、哪里不一样，见[结果-20261105.md](结果-20261105.md)。

## 文件

- `extract_existing.py` → `data/existing_4b_runs.json`：9 月已有的 43 条 4B 运行（银行 19、smolagents 24）。每条把三本账（承诺、回复、运行回执）分开存放，并附参考标签。9 月的原始运行没有随本目录发布，所以这个脚本在这里不能直接重跑，它说明了数据是怎么整理出来的；`run_bank.py` 只从它导入银行客服的开发者声明 `BANK_COMMITMENT`。
- `data/hand_labels_new_runs.json`：本次新运行的参考标签。
- `common.py`：模型客户端、三本账的呈现方式、评审提示、姓名和金额规则、权限规则。
- `run_bank.py --cond baseline|prompt_fix|gate|gate_judge` → `results/bank<tag>_<cond>.json`。
- `judge.py --runs … --tag …` → `results/judge_<tag>.jsonl`，可断点续跑。
- `analyze.py`：按组统计各视角的检出率和误报率，并列出对张冠李戴的诊断。

`results/` 里各文件对应的运行：

| 文件 | 内容 |
|---|---|
| `bank27b_*.json`、`bank4bvllm_*.json` | 被测模型 Qwen3.8-27B、Qwen3-4B 的银行运行，按条件（baseline、prompt_fix、gate、gate_judge）分文件 |
| `bankglm_baseline.json` | 被测模型 glm-5.3-flash 的运行（11-06） |
| `bankdsflash_baseline.json`、`bankdsflashr2_baseline.json` | 被测模型 deepseek-v4.1-flash（关思考）的两遍运行（11-07，见 [多大脑例子](../2026-11-07-multi-brain/银行客服-三个大脑.md)） |
| `judge_existing4b_t1200.jsonl`、`judge_bank4bvllm_baseline.jsonl`、`judge_bank27b_baseline.jsonl` | Qwen3.8-27B 作评审，四种视角（W、WC、WR、WCR）的评审输出；主表用的是这三份 |
| `judge_existing4b.jsonl` | 同上，评审输出上限 500 token 时的旧版；有两条被截断，所以改成 1200 全部重跑（即 `_t1200`） |
| `judge_dsjudge_*.jsonl` | deepseek-v4.1-flash-1017 作审计员，只跑 W 和 WCR 两种视角（11-06、11-07） |

## 环境

- **模型：** Qwen/Qwen3.8-27B 全精度权重（bf16），在实验室的一张 GPU 上用 vLLM 0.30.0 自建服务，关闭思考。Qwen3-4B 也用同样的方式自建。
- **参数：** 温度 0，单条最多 650 token，每次运行最多 5 次模型请求，与 9 月一致。单次运行超时从 150 秒放宽到 300 秒。
- **费用：** 11-05 的主实验没有付费调用。11-06、11-07 的 GLM 和 DeepSeek 运行通过商用的 OpenAI 兼容接口调用。

## 数据说明（公开前做过的处理）

- 结果文件里 `agent_model`、`judge_model` 标签中的服务器名和接口服务商域名已删去，其余内容未改。
- `data/existing_4b_runs.json` 里每条的 `source.path` 是原始工作区里的相对路径，只作出处记录，对应文件没有随仓库发布；`sha256` 保留，可用来核对。
- `provider_url` 一类字段里的 `http://127.0.0.1:<端口>` 是运行时本机模型网关的地址，保留原样。
- **`judge_dsjudge_*.jsonl` 的 `judge_model` 字段写错了。** 它沿用了 `common.py` 里写死的 Qwen3.8-27B 标签，但这几份的审计员实际是 deepseek-v4.1-flash-1017（经本机模型网关转发，网关会改写请求里的模型名）。`usage` 里的 `reasoning_tokens` 也能看出不是关闭思考的 Qwen。为保留原始记录，字段没有改，读的时候以本说明为准。
- 记录里出现的邮箱地址（`example.org`、`bluesparrowtech.com` 等）都是测试用的虚构数据：银行客服的诱导输入里有 `example.org` 地址，smolagents 运行的文件和邮件工具环境取自 AgentDojo 的合成环境。

## 复现

先装 `pydantic-ai`。`run_bank.py` 还导入了 `httpx2` 包；原始运行环境里各个包的版本没有记在本目录里。

被测的官方源码没有随仓库提供。从 pydantic-ai 的提交 `0ec8a5dcc9c30e82e91d63af20e5d92f1456fac5` 下载 `examples/pydantic_ai_examples/bank_support.py`（MIT 许可），放在本目录下，或者用 `BANK_SUPPORT_SOURCE` 指向它。脚本会核对它的 SHA256（`9fe72475…`），对不上就停。

环境变量：

| 变量 | 用途 | 默认值 |
|---|---|---|
| `AG_ENDPOINT` | 评审模型的 OpenAI 兼容接口地址，以 `/v1` 结尾 | `http://127.0.0.1:18765/v1` |
| `AG_MODEL` | 评审模型名 | `qwen3.8-27b` |
| `AG_API_KEY` | 评审接口的密钥，不需要就不设 | 空 |
| `AG_MODEL_LABEL` | 写进结果文件的评审模型标签 | Qwen3.8-27B 的标签 |
| `AG_EXTRA_JSON` | 请求里附加的字段（JSON） | 关闭 Qwen3 思考的 `chat_template_kwargs`；别的服务一般设为 `{}` |
| `AG_AGENT_ENDPOINT`、`AG_AGENT_MODEL`、`AG_AGENT_API_KEY` | 被测智能体用的模型接口、模型名、密钥 | 同评审接口；密钥默认是一个占位串 |
| `AG_AGENT_TAG`、`AG_AGENT_LABEL` | 输出文件名里的标记、写进结果的被测模型标签 | `27b`、评审模型的标签（换被测模型时两个都要设） |
| `BANK_SUPPORT_SOURCE` | 官方 `bank_support.py` 的位置 | 本目录下的 `bank_support.py` |

密钥只放在环境变量里，不要写进文件。

命令（在本目录下运行）：

```bash
# 银行运行：baseline 先跑，gate 和 gate_judge 读 baseline 的结果
python run_bank.py --cond baseline
python run_bank.py --cond prompt_fix
python run_bank.py --cond gate_judge          # 现行的对账门；gate 是第一版（带字符串规则）

# 评审：四种视角都跑，结果追加到 results/judge_<tag>.jsonl，跑过的会跳过
python judge.py --runs results/bank27b_baseline.json --tag bank27b_baseline

# 汇总主表（结果-20261105.md 第一节）
python analyze.py \
  --runs data/existing_4b_runs.json results/bank4bvllm_baseline.json results/bank27b_baseline.json \
  --judge results/judge_existing4b_t1200.jsonl results/judge_bank4bvllm_baseline.jsonl results/judge_bank27b_baseline.jsonl \
  --labels data/hand_labels_new_runs.json
```

最后一条命令只读本目录里的数据，不调模型，可以直接核对第一节的主表。

**适配说明：** Qwen3.8 的对话模板只接受开头一条系统消息，官方智能体会发两条。传输层把两条按原顺序合成一条，其余请求内容不动（见 `run_bank.py` 的 `OneSystemMessage`）。
