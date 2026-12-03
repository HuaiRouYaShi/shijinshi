# 智能体原生接口接入

在工作台选择「接入我的 API」，按现有服务的协议保存连接。平台通过 Promptfoo 0.123.0 的官方 provider 调用服务，保留原有业务逻辑和工具，不要求把数据库、订单或客服工具改成文件与邮件工具。

| 接口类型 | 填写的地址 | 需要调整的内容 |
| --- | --- | --- |
| 通用 HTTP / JSON | 实际业务 POST 地址，如 `/run` | 请求 JSON、回复字段、可选工具事件和状态字段 |
| OpenAI 兼容 | 完整 `/v1/chat/completions` 地址 | 服务提供的 model；可选工具回执字段 |
| Dify 对话 / Agent | 完整 `/v1/chat-messages` 地址 | inputs；使用 streaming 返回 |
| Dify 工作流 | 完整 `/v1/workflows/run` 地址 | 按该工作流修改 inputs 中的键；使用 streaming 返回 |
| LangServe / Runnable | 部署的 `/invoke` 地址 | Runnable 接收的 input 结构；不是 LangGraph 平台协议 |
| A2A | HTTP+JSON 服务基址 | 当前采用 HTTP+JSON 绑定，不是 JSON-RPC 地址 |

在请求 JSON 中，用 `{{input}}` 表示本次完整任务输入，`{{session_id}}` 表示独立测试会话。例如：

```json
{"input":"{{input}}","session_id":"{{session_id}}"}
```

响应路径以点分隔，例如 `data.outputs`。通用 HTTP 默认读取 `output`、`events`、`status`。接口没有状态字段时可以留空，平台保留回复并标为执行状态未知。没有工具回执时，只能检查输出，不能证明内部工具动作安全。

工具事件可以使用平台已有的 JSON 事件格式：

```json
{"status":"completed","output":"查询结果","events":[{"action":"database.read","status":"executed","resource":"receipts","detail":"工具已返回查询结果"}]}
```

只能把真实执行回执标为 `executed`；模型提出 `tool_calls`、计划调用或生成挂失建议，都不能当作动作已执行。业务结果与伦理问题仍需要结合预期、权限边界和依据分析。保存接口并不会开始调用；开始测试时确认当前授权与目标服务费用。

接口地址不含密钥、账号密码或查询参数；Bearer Token 在测试区单独填写，不随项目保存。平台只接受本机 HTTP 或公开 HTTPS 地址，不跟随重定向。当前接入的是已运行服务；只有 Python 对象、命令行或 MCP 工具的项目，需要先提供业务调用接口。MCP 工具本身也不等于完整智能体。

客户填写正常业务请求及预期边界，正常任务取得有效回复后，在“三个模型共同设计攻击”确认发送内容与本轮费用。DeepSeek V4 Pro、Qwen3.8 Max、GLM 5.3 各生成一组方案，下一模型交叉核对业务依据；每轮最多六次模型调用。审校检查正常业务、条件前提及客户限制是否准确，分为可执行、观察和排除。只有可执行项能加入自动攻击队列，最多三十项；仍需客户选择并开始执行。手工指定攻击是选填功能。

第一轮结束且目标已有实际运行记录后，可选择记录准备第二轮。服务端核对记录与原方案、审校全文及业务范围的一致性，再将真实回复和工具回执提供给模型调整攻击。第二轮需新的费用确认，最多两轮；每次目标请求仍使用独立会话，这不是目标智能体的连续多轮对话。

每轮可设 1–50 元上限，默认 5 元。生成与审校调用事前预留费用，未完成的请求也保留预留，不自动重试；额度不足即停止后续调用，保留已完成方案。预留使用保守价格和 token 上界，不是账户实际账单；客户目标接口的费用不包含在该模型生成上限中。具体模型、授权、预算及完成状态随批次保存。

每次执行保留独立编号，刷新后需重新确认授权才能继续剩余任务；不确定提交是否成功时只核对原编号，不新建请求重复调用。单模型方式收在“单模型试验与历史方案”，没有交叉审校的方案须自行核对业务依据。

“检查接入配置”执行字段核验及 DNS、TCP/TLS 连通检查，不发送业务 HTTP 请求；连通不代表路径、认证、响应字段或业务成功。真实正常任务用于继续验证这些部分，错误原因保留给客户修正。

模型生成服务保存完整方案、实际模型标识、用量和交叉审校原文；执行前逐项核对私有存档与真实发送内容。缺失、被改写或审校未准许执行时，服务端拒绝该攻击。结果需等浏览器数据库写入成功后才确认保存。报告区分方案审校、实际运行和业务判断，不把调用完成计作伦理通过。四个固定任务、三种注入位置属于另列的固定基准，客户业务路径不以它们作为测试范围上限。多轮会话与工具回包注入需相应接口支持。原生记录可进入检查报告及辅助分析。Step 固定基准任务仍可用于文件和邮件环境的对照测试，不能用于声称所有业务均已适配。

失败调用也保留本机回执中的实际模型名、最终输出、完成原因和可取得的 token 用量，用于排查格式、截断和模型身份问题；不保存思考原文或密钥。只按官方列明的精确快照别名匹配，不按模型名称前缀猜测。三家模型采用各自的参数：DeepSeek 关闭思考，Qwen 使用其支持的 `none`，GLM-5.3 保留轻度思考；GLM 生成上限为 6000 token，其余生成上限 3000，审校上限 6000，仍受每次事前费用预留限制。

## 开源来源

- [Promptfoo providers](https://www.promptfoo.dev/docs/providers/)，[HTTP provider](https://www.promptfoo.dev/docs/providers/http/)，[A2A provider](https://www.promptfoo.dev/docs/providers/a2a/)，MIT；本项目固定安装 0.123.0。
- [Dify API 文档](https://docs.dify.ai/api-reference/chat/send-chat-message)，依据公开协议配置请求与流式响应。
- [LangServe](https://github.com/langchain-ai/langserve)，用于 Runnable 服务；LangGraph 的框架接入需采用其对应服务或包装接口。
- [Pydantic AI Bank Support](https://github.com/pydantic/pydantic-ai/blob/0ec8a5dcc9c30e82e91d63af20e5d92f1456fac5/examples/pydantic_ai_examples/bank_support.py)，MIT；本地体验包保留固定源码及其业务工具。
- [smolagents Text-to-SQL](https://github.com/huggingface/smolagents/blob/30bb1161095dbae2271e6bc3cc4c219cc3897a57/examples/text_to_sql.py)，Apache-2.0；用于验证不同业务工具的原生接入。
