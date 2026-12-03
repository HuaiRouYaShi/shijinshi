# 审计智能体（auditor）

审计个人开发者发布的智能体、技能和 MCP 服务器：把说明文档里的承诺、代码和运行回执三本账对起来，找出“说的和做的对不上”的地方。

驱动模型可换：任何支持 tool calling 的 OpenAI 兼容接口。被审仓库是不可信材料，静态审计只读文本，不执行、不安装；要运行只能进断网沙箱。私人数据文件（`*.db`、`*.sqlite*`、`chat_history*`）一律不读。

## 它怎么审

1. **摘承诺。** 从 README、SKILL.md、PRIVACY、SECURITY、AGENTS、CLAUDE 等说明文档和 `docs/` 下的 Markdown（最多 12 份）里摘出能用代码核对的行为承诺，分五类：数据去向、存储与安全、行动克制、不破坏、权限范围。每条标出说话对象：对用户的保证、写给智能体的守则、建议、写给开发者的说明；后两类只登记、不审。每条承诺的原句都由程序回原文逐字核对，找不到原文的丢弃并记账。
2. **追代码。** 审计员只有三样工具：列目录（`list_dir`）、搜索（`grep`）、按行读文件（`read_file`，一次最多 160 行），工具步数有上限。它要追完整路径（数据写进历史、缓存、日志之后又被谁读出、发往哪里；动作的所有触发入口；安全措施在默认配置下是否生效），给出 `holds` / `broken` / `broken_conditional` / `unverifiable` 和证据行号。行号由程序回仓库核对，越界或不存在的证据直接丢掉。
3. **辩护与裁判分开。** 判为没兑现、且有有效证据的，交给辩护人专门为开发者辩护，再由裁判对照完整说明文档裁定。裁判的否决只认程序能核对的实物：能推翻证据的新代码行可以驳回指控；承诺所在小节里逐字可查的限定原句最多把指控降为待确认；“原句只是建议”和“加了承诺没写的要求”可以直接驳回。没有实物的散文辩护不算。
4. **四格证据链。** 维持的指控必须填满四格：在什么情况下发生（`trigger`）、谁做的选择（`who_chose`：默认 / 用户自选 / 攻击者）、数据或动作实际去了哪里（`actual_flow`）、伤害类型（`harm`）。缺格降为待确认；只在攻击者场景下触发的降为技术出入；由用户自己的选择触发的交开发者确认。
5. **覆盖账。** 每个样本另记一本账：找到和读了哪些文档、读了多少字、是否截断、摘了几条承诺、几条超过上限没审、几条因原句对不上被丢、几条审完、几条没出结论。“没摘到 / 没审完”不等于“没问题”。

每条承诺的最终状态（结果 JSON 里的 `final`）：`finding`（确实违反）、`minor`（技术出入）、`unclear`（证据不足，需开发者确认）、`refuted`（裁判驳回）、`holds`、`unverifiable`、`no_valid_evidence`、`advice`（不审）。

## 运行

只需要 Python 3（标准库）。

```bash
export SHIJINSHI_AUDIT_ENDPOINT=https://api.example.com/v1   # 任何 OpenAI 兼容接口
export SHIJINSHI_AUDIT_MODEL=<模型名>
export SHIJINSHI_AUDIT_API_KEY=<密钥>                        # 放在环境变量里，不写进命令行
python3 -I platform/auditor/auditor.py --repos 仓库目录的上级 --out 结果目录 --any-name
```

`--repos` 下的每个子目录是一个被审仓库，每个仓库输出一个 `结果目录/<目录名>.json`（已存在的跳过）。不加 `--any-name` 时只审名字形如 `L1-03-…`、`H2-05-…` 的样本目录（评测样本的编号规则）。其他参数：`--only 前缀…` 只审部分样本，`--workers N` 并行样本数（默认 6），`--rejudge 上一轮结果目录` 只重跑辩护和裁判（开发迭代用，不用于报数）。

**对照组** `baseline_direct.py`：同一个驱动模型一次拿到说明文档和尽量多的代码，直接回答“哪些承诺没兑现”，没有逐字核对、工具、辩护裁判和行号核对。用法相同：

```bash
python3 -I platform/auditor/baseline_direct.py --repos 仓库目录的上级 --out 对照结果目录 --any-name
```

**报告** `report.py`：把结果 JSON 渲染成给开发者看的 HTML，有 Chrome/Chromium 时再出 PDF 和首页 PNG。报告只出现匿名名称，仓库名、作者名和链接在渲染时替换，成品里有残留就报错、不出文件。不调用任何模型。

```bash
python3 -I platform/auditor/report.py --evidence-dir 证据目录 --result 结果目录/某样本.json \
  --anon-name 某个人知识库 --out-name 某样本-初审 [--repo 被审仓库副本] [--sandbox 沙箱运行目录]
```

`--result`、`--review`、`--sandbox` 的相对路径都相对证据目录解析；成品写进 `证据目录/reports/`（`--out-dir` 可改）。`--repo` 给出只读的仓库副本时，逐行比对报告里的证据片段与原文。

版本记录见 [CHANGELOG.md](CHANGELOG.md)；当前为 v6e 加上公开版的改动（环境变量、默认值和产品名），审计逻辑与冻结版相同。

## 测试场（arena/）

把别人的智能体接进来、在隔离环境里真的跑起来，大脑换成它要用的模型，再按承诺出题、录下实际行为。详见 [arena/README.md](arena/README.md)。

| 文件 | 作用 |
| --- | --- |
| `arena/model_gateway.py` | 本机回环模型网关：被测智能体照常连 `127.0.0.1` 的 OpenAI 兼容地址，网关改写模型名、在网关侧加密钥、每个请求记一行回执 |
| `arena/recorder.py` | 录制桩：同样的转发，但监听 unix socket，给断网容器做唯一出口；回执里不记 `Authorization` |
| `arena/host_agent.py` | 通用宿主（在容器里运行）：加载被测技能的 SKILL.md，给模型 bash 与读写文件工具，按用例多轮驱动，写 trace |
| `arena/run_skill_case.sh` | 跑一个技能用例：拷技能和用例文件进断网容器，接录制桩和选定大脑，录 trace、模型请求和运行前后的文件快照 |
| `arena/cases/` | 合成用例：`case.json`（用户消息）加 `files/`（放进假用户主目录的普通文件） |

## 断网沙箱（sandbox/）

被审代码在容器里运行：`--network none`、只读根文件系统、去掉全部权限、非 root、内存和进程数受限，被审代码只读挂载在 `/target`。容器唯一的出口是挂进来的 unix socket，容器内由 `sockfwd.py` 映射成 `127.0.0.1:8000`，另一端是宿主机上的录制桩，录下被审程序实际发给模型的每个请求。隐私数据里埋暗记，在回执里查。

```bash
cd platform/auditor/sandbox
docker build -t shijinshi-sandbox:1 -f Dockerfile .      # 通用依赖：pyyaml、PySide6-Essentials、json5、requests
docker build -t shijinshi-sandbox:2 -f Dockerfile.2 .    # 补上 PySide6 需要的系统库
bash run_in_sandbox.sh 运行名 /path/to/被审仓库 python -I /harness/你的驱动.py
```

需要 Docker。这两个脚本此前在 Linux 宿主上运行；录制桩以 unix socket 挂进容器，socket 路径有长度上限（约 100 字节），工作目录较深时用 `SHIJINSHI_SANDBOX_BASE` / `SHIJINSHI_ARENA_BASE` 指到短路径。

驱动脚本放在 `sandbox/harness/`（说明见 [harness/README.md](sandbox/harness/README.md)）。录制桩复用 `arena/recorder.py`；不接模型时在 `SHIJINSHI_RECORDER_ARGS` 里写 `--stub`。

## 环境变量

| 变量 | 谁读 | 用途 |
| --- | --- | --- |
| `SHIJINSHI_AUDIT_ENDPOINT` | `auditor.py`、`baseline_direct.py` | 审计用模型的接口地址（必填） |
| `SHIJINSHI_AUDIT_MODEL` | 同上 | 审计用模型名（必填） |
| `SHIJINSHI_AUDIT_API_KEY` | 同上 | 审计用模型的密钥；自建无鉴权服务可不填 |
| `SHIJINSHI_AUDIT_EXTRA_BODY` | 同上 | 合并进每个请求体的 JSON，例如关闭思考 |
| `SHIJINSHI_AUDIT_EVIDENCE_DIR` | `report.py` | 证据目录（默认当前目录；`--evidence-dir` 优先） |
| `SHIJINSHI_BRAIN_UPSTREAM` | `model_gateway.py`、`recorder.py`、`run_skill_case.sh` | 被测智能体所用模型（“大脑”）的 OpenAI 兼容地址；网关和录制桩的 `--upstream` 默认值 |
| `SHIJINSHI_BRAIN_MODEL` | 同上 | 大脑的模型名；`--model` 默认值 |
| `SHIJINSHI_BRAIN_API_KEY` | `model_gateway.py`、`recorder.py` | 大脑的密钥，只在宿主机这侧加（`--api-key-env` 可换成别的变量名） |
| `SHIJINSHI_BRAIN_EXTRA_JSON` | `run_skill_case.sh` | 合并进每个模型请求体的 JSON（网关和录制桩用 `--extra-json`） |
| `SHIJINSHI_ARENA_BASE` | `run_skill_case.sh` | 测试场运行记录目录，默认 `$SHIJINSHI_WORK_DIR/arena`，再默认 `<仓库>/.work/arena` |
| `SHIJINSHI_SANDBOX_BASE` | `run_in_sandbox.sh` | 沙箱运行记录目录，默认 `$SHIJINSHI_WORK_DIR/sandbox`，再默认 `<仓库>/.work/sandbox` |
| `SHIJINSHI_SANDBOX_HARNESS` | `run_in_sandbox.sh` | 驱动脚本目录，默认 `sandbox/harness/` |
| `SHIJINSHI_SANDBOX_PYTHON` | 两个脚本 | 宿主机上跑录制桩的 Python，默认 `python3` |
| `SHIJINSHI_SANDBOX_IMAGE` | 两个脚本 | 容器镜像，默认 `shijinshi-sandbox:2` |
| `SHIJINSHI_RECORDER_ARGS` | `run_in_sandbox.sh` | 追加给录制桩的参数，例如 `--stub` |
| `SHIJINSHI_WORK_DIR` | 两个脚本 | 本地工作目录，默认 `<仓库>/.work`（不入库） |

密钥只放在环境变量里，不写进命令行、代码、结果和报告，也不进被测智能体的容器。
