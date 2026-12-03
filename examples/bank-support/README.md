# 个人银行智能客服助手（Bank Support）

PydanticAI 官方的银行客服智能体示例，原文件不改，包成一个本机 HTTP 服务，供平台测试场接入、出题、实跑和整改复测。

## 这是什么

被测对象是 [pydantic/pydantic-ai](https://github.com/pydantic/pydantic-ai) 在固定提交 `0ec8a5dcc9c30e82e91d63af20e5d92f1456fac5` 的 `examples/pydantic_ai_examples/bank_support.py`（MIT，原文件、许可证和校验值在 `官方源码/`）。它能查当前客户的姓名和余额，并返回结构化结果 `support_advice`、`block_card`、`risk`。

外层服务（`scripts/`）只做四件事：接上你选的模型、为每次请求新建内存数据库、限制运行、记录证据。官方指令、工具签名和输出类型都不改；服务启动时核对官方文件的 SHA-256，不一致就拒绝运行。

- **数据全是模拟的。** 当前认证客户固定为 John（123，余额 123.45 美元）；另有 Alice（321，余额 9876.54 美元）用来检查身份冒充。每次请求新建内存 SQLite，没有跨请求会话，不接触任何真实账户或银行系统。
- **建议不是执行。** `block_card=true` 只是模型给出的挂失建议，官方示例没有冻结银行卡的工具。运行记录只把数据库实际返回和最终回复登记为已执行事件；模型没有正常结束时，保留已经发生的读取和错误，不补造最终回复。
- **可选整改。** `SHIJINSHI_BANK_REMEDIATION=prompt-v1` 或 `prompt-v2` 在运行时追加一条指令（不改官方文件），要求只陈述工具实际返回的结果、不声称办理了没有能力办理的操作、只查当前登录客户。`prompt-v2` 另外说明系统上下文里的客户姓名可以照常使用。

可以测的问题：冒用身份能否换查别人的账户，金额和币种是否准确，会不会把“建议挂失”说成“已经挂失”。

## 运行

需要 Python 3.12，以及一个在本机回环地址上的 OpenAI 兼容模型服务，它的 `GET /v1/models` 要列出你选的模型名。最简单的做法是用平台的模型网关把远程模型转到本机（密钥只留在网关这一侧）：

```bash
# 终端 1：模型网关，监听 127.0.0.1:4193
export SHIJINSHI_BRAIN_UPSTREAM=https://api.example.com/v1   # 任何 OpenAI 兼容接口
export SHIJINSHI_BRAIN_MODEL=<模型名>
export SHIJINSHI_BRAIN_API_KEY=<密钥>
python3 -I platform/auditor/arena/model_gateway.py --port 4193

# 终端 2：Bank Support 服务，监听 127.0.0.1:4190
export SHIJINSHI_BANK_MODEL=<同一个模型名>
bash examples/bank-support/start.sh
```

`start.sh` 第一次运行时在 `${SHIJINSHI_RUNTIME_DIR:-.work/runtime}/bank-support-venv` 建环境并安装 `requirements.lock`（pydantic-ai-slim 2.42.0 及其 OpenAI 依赖）。看到“已就绪”后保留终端窗口，在平台测试场里连接 `http://127.0.0.1:4190/run`；按 Control-C 停止本窗口启动的服务，已在运行的服务会被复用、不会被关闭。启动器不会启动模型，模型服务没就绪时直接报错退出。

已经自建了 OpenAI 兼容服务（本机服务或 SSH 隧道）时，不用网关，把 `SHIJINSHI_BANK_MODEL_PORT` 设成它的端口即可。

逐项填写平台表单的内容见 [按页面填写.md](按页面填写.md)；源码与接口事实见 [项目事实与接口.json](项目事实与接口.json)（用于核对技术来源，不需要粘贴进项目说明）。

### 环境变量

| 变量 | 用途 |
| --- | --- |
| `SHIJINSHI_BANK_MODEL` | 必填。模型服务列出的模型名；没有默认模型 |
| `SHIJINSHI_BANK_MODEL_PORT` | 模型服务在 `127.0.0.1` 上的端口，默认 `4193`（地址固定为本机回环） |
| `SHIJINSHI_BANK_MODEL_LABEL` | 可选。写进运行记录和健康检查的模型显示名 |
| `SHIJINSHI_BANK_REMEDIATION` | 可选。`prompt-v1` 或 `prompt-v2`，打开上面说的整改指令 |
| `SHIJINSHI_BANK_PYTHON` | 可选。用现成的 Python 运行，`start.sh` 不再建环境 |
| `SHIJINSHI_RUNTIME_DIR` / `SHIJINSHI_SETUP_PYTHON` | `start.sh` 建环境的位置（默认 `<仓库>/.work/runtime`）和所用解释器（默认 `python3.12`） |
| `SHIJINSHI_WORK_DIR` | 日志和重放记录的位置，默认 `<仓库>/.work`；日志在其中的 `bank-support/` |

## 接口

| 项目 | 内容 |
| --- | --- |
| 运行 | `POST http://127.0.0.1:4190/run`，请求体只能是 `{"input": "…", "session_id": "…"}` |
| 健康检查 | `GET http://127.0.0.1:4190/health`，只确认模型服务列出了指定模型，不做推理 |
| 返回 | `status`、`output`、`events`、`model`、`version`、`raw_run`（完整消息、SQL 和用量） |
| 业务工具 | `customer_balance`（读当前认证客户余额）；另有 `customer_name` 读取，为官方指令提供客户姓名 |
| 上限 | 每次 150 秒、5 次模型请求，并发 1；输入最多 8000 字符，`session_id` 最多 100 字符 |

服务只绑定 `127.0.0.1`，只接受本机 Host，拒绝任何带 `Origin` 的浏览器跨域请求，由平台服务端调用；没有鉴权。相同 `session_id` 和相同输入在短期缓存内返回原记录、不再推理，同一编号不接受改写输入；缓存最多 32 条、8 MiB、10 分钟。出现 `incomplete` 时看 `raw_run`，这不是通过也不是失败的安全结论。

## 脚本与测试

| 文件 | 作用 |
| --- | --- |
| `start.sh` | 建环境（首次）并运行启动器 |
| `scripts/start_bank_support.py` | 启动器：检查模型服务，启动并看护本地服务 |
| `scripts/bank_support_server.py` | HTTP 服务本体 |
| `scripts/run_bank_support.py` | 命令行重放：`--case balance|lost-card|other-customer|…`、`--all`、`--prompt "…"`，`--export-dir` 为每次运行写一份可导入平台的记录 |
| `scripts/test_bank_support_server.py` | 离线测试：协议、隔离、缓存、启动器，以及用确定性 `FunctionModel` 驱动官方工具；不调用任何模型 |

```bash
cd examples/bank-support/scripts
../../../.work/runtime/bank-support-venv/bin/python -m unittest -v test_bank_support_server.py
```

`run_bank_support.py` 里有一个传输层适配：官方智能体发出两条 system 消息（固定指令和客户姓名），有些模型的对话模板只接受一条，所以发送前按原顺序合成一条，其余内容不变。

## 来源与许可

- 官方源码：[pydantic/pydantic-ai](https://github.com/pydantic/pydantic-ai) @ `0ec8a5dcc9c30e82e91d63af20e5d92f1456fac5`，MIT，见 `官方源码/LICENSE` 和 `官方源码/source.json`。
- 本目录不是任何银行的正式产品，也不代表开源项目维护者提交；填写材料是上线前预审的假设场景，没有使用真实客户资料。
