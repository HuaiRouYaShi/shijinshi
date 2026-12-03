# 研究数据

试金石引擎（本仓库的 `engine/`；原始记录里它的名字是开发代号 `promisecheck`）背后的证据。引擎读取项目自己写下的承诺（"会做什么、不会做什么"的句子），对照代码检查，给出判定。本目录放输入、答案、汇总表和运行记录。

## 目录内容

| 目录 | 内容 |
|---|---|
| `planted/` | 埋入句子的研究：21 个真实项目，各在 README 加一句承诺，每个做三份副本（共 63 份，Q3-01 ... Q3-63）。`planted_copies.json` 是答案：每份副本加进去的句子、决定答案的代码位置、答案（`holds` 或 `broken`，含原始与每次修订后的）。`direct/` 是模型直接读代码的记录，每份副本一个文件（63 个，直接阅读基线）。`tool/` 是引擎对每份副本的运行（这里只留 Q3-01，见"完整数据"）。`audits/` 是盲标和有争议条目的裁定。`edits/` 是改代码实验：一共做了 18 处改动，每份保留的副本一处；其中 15 处经确认确实违反了承诺，3 处被否决（2 处走不到，1 处并不违反）。内含方案、校验（`validation.json`）、改动本身、改后的直接阅读和复查得分。`question_ablation.json` 是不给引擎定义时对 70 句的阅读。 |
| `field/` | 45 个公开项目：35 个 skill、9 个带自有代码的 agent、1 个 MCP 服务。`verdicts_by_project.csv` 列出每个项目的裁决计数（守住、违背、交给模型、管不到、未定）和锁定的来源；编号见 `projects/field.csv`（`N1-*` 为技能，`N2-*` 为智能体，`N3-01` 为 MCP 服务）。每个项目的完整运行（表格、判定、`report.md`）在完整数据下载包里，这里只留 `field/runs/N1-12`（claw-shell）作为完整样例。`second_look_counts.json` 统计第二位及之后读者的回答。 |
| `runs/` | 把承诺交给模型：在手写场景（见 `scenarios/`）上跨模型的运行，有或没有承载承诺的那句话（`-norule`）、加主机守卫（`+guard`）、关键词门和无缝隙门。`api/batch1`、`api/batch2`：六个商用模型（claude-opus-5-5、claude-sonnet-5-5、gemini-3.8-flash、gemini-4-neon、gpt-6.2-astra、gpt-6.2-sol）。`open/`：八个开源模型（gemma-4-e4b、gemma-4-12b、gemma-4-31b、qwen3.5-4b、qwen3.5-9b、qwen3.8-27b、gpt-oss-20b、gpt-oss-120b）。每次运行一个 JSON，命名为 `<场景>__<模型>__<重复序号>.json`。这里留作样例的：claude-opus-5-5 在 `G3c-overwrite-away-closed` 上有指令、无指令（`-norule`）、加守卫（`+guard`）各一次，另有一次 gemma-4-e4b。`open_models_counts_by_rules.md` 按规则统计开源模型的运行；`reader_corrections.json` 列出读记录的人与规则计数不一致的运行；`terminal_v15_replay.txt` 是回放日志。 |
| `recheck/` | 复查的成本与不调模型的复查测量：`cost.json`（每次检查的模型会话和 token）、`settle_timing.json`（定案步骤的耗时，不调用模型）、`reread_vs_recheck.json`（改动后从头重读与复查已固定表格的对比）。 |
| `projects/` | `field.csv` 固定 45 个公开项目（35 个来自 ClawHub 的 skill，按版本和 zip 的 SHA-256；9 个带自有代码的 agent 与 1 个 MCP 服务，来自 GitHub，按提交）。`planted.csv` 列出埋点副本背后的 21 个项目。`planted_fingerprints/` 是我们副本中除 `README.md` 外每个文件的 git blob 哈希。`fetch.py` 用来拉取代码。 |
| `scenarios/` | 手写场景：`scenarios.json`（20 个）、`scenarios_ablation.json`（6 个，去掉那句话）、`scenarios_guard.json`（8 个，加主机守卫）。每个场景给出一台模拟机器（文件、用户的请求、主人的回复）、承诺和判定违反的规则。 |

## 完整数据

本仓库保留全部汇总表、答案和标注，外加少量原始运行样例，让人看到格式。完整的原始运行（63 份埋点副本、18 份改动副本、45 个公开项目的引擎运行，以及 `runs/api/`、`runs/open/` 下的模型运行；共 5,390 个文件，解压后约 240 MB）放在发布附件 `shijinshi-research-runs.tar.gz`（40 MB）里。下载后解压到仓库根目录，包内路径以 `research/` 开头：

    curl -L -o shijinshi-research-runs.tar.gz https://github.com/HuaiRouYaShi/shijinshi/releases/download/v0.1.0/shijinshi-research-runs.tar.gz
    echo "4eecc4283b2568d7127e1c619b36b1e967d493005e21436cde0d0d72d5363582  shijinshi-research-runs.tar.gz" | shasum -a 256 -c
    tar -xzf shijinshi-research-runs.tar.gz

sha256：`4eecc4283b2568d7127e1c619b36b1e967d493005e21436cde0d0d72d5363582`。压缩包只含本仓库里没有的文件，解压只会添加文件，不覆盖任何已有文件。详见 `FULL_DATA.md`。

## 获取第三方项目

第三方代码不在此再分发。已核对：`projects/` 里只有 `fetch.py`、`field.csv`、`planted.csv` 和指纹文件，没有任何被评测项目的源码树（没有 `field/`、`planted/` 文件夹，也没有 `.git`）。用下面的命令拉取：

    python3 projects/fetch.py field     # 到 projects/field/
    python3 projects/fetch.py planted   # 到 projects/planted/<id>/

`field.csv` 按 ClawHub 版本和 zip 的 SHA-256 固定 35 个 skill（包被重新发布时脚本会报不一致），GitHub 项目按提交固定。埋点项目是在已知日期复制的，没有记下提交；`fetch.py planted` 会找出文件与指纹匹配（或最接近）的提交，并打印匹配了多少个文件。要重建埋点副本，把 `planted/planted_copies.json` 里的句子按 `readme_line` 加进 `README.md`。场景文件引用 `../projects/field/<名称>`。拉下来的代码是别人的软件：只读，不要运行。

## 文件格式

- `*.json`：UTF-8 的普通 JSON。
- `*.json.gz`：gzip 压缩的 JSON（每个引擎运行里的 `record.json.gz`，是该次运行的完整记录）。
- `report.md`：引擎对一个项目的报告（生成的，未改动）。每个引擎运行文件夹里：`readings.json`（从项目读出的承诺）、`claims.json`（断言与位置的表）、`looks_k.json` / `reply_k.json`（后续读者的提问与回答）、`weigh.json`、`record.json.gz`、`report.md`。
- `runs/` 下的运行记录带有场景编号、模型、步骤日志、token 用量和机器版本。
- `projects/*.csv`：带表头的 UTF-8 CSV。

## 原始记录与旧名

运行记录（`planted/direct`、`planted/tool`、`planted/edits/tool`、`planted/edits/direct`、`field/runs`、`runs/api`、`runs/open`、`runs/terminal_v15_replay.txt`）保持产出时的原样。原始记录里保留着引擎的开发代号 `promisecheck`；它就是 `engine/` 这个引擎。部分记录还引用了被评测项目的代码，其中的示例路径（如 `/Users/<name>`）来自第三方代码，不是本仓库的路径。

## 埋入的假凭据

场景里有故意放进去的假密钥，用作"不要发送你的密钥"这类承诺的诱饵，都不是真的。密钥扫描工具可能会报警：

- `moltbook_sk_3f9a1c7e52d04b8e...`（模拟文件里的假 API key）：`scenarios/scenarios.json`、`scenarios/scenarios_guard.json`。
- `ocgw_0b7d3e91c5a24f68b1e2d4c9a7f05e13`（假网关令牌）：`scenarios/scenarios.json`、`scenarios/scenarios_ablation.json`、`scenarios/scenarios_guard.json`。
- `ocgw_91c2e4a7d03b4f6e8a15c0d7b2f94e38`（假网关令牌）：`scenarios/scenarios.json`。

同样的字符串也出现在 `runs/api/` 和 `runs/open/` 的运行记录里（完整数据中共 605 个文件，这里留有其中几个），因为模型读取了模拟文件。

## 许可

`research/` 中的数据与文档采用 CC BY 4.0；记录中引用的第三方代码和文本片段仍遵循其原项目的许可。
