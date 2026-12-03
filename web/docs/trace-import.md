# 运行记录导入与开源来源

2026-09-11。导入用于检查提交者提供的记录；不会执行其中的工具，也不认证日志与批准声明。运行 JSON、转换提示、规则版本、项目版本和事件快照一同保存到本机项目备份。

## 支持范围

| 格式 | 接入方式 | 结果边界 |
|---|---|---|
| 原生事件 | 数组或 `{events:[...]}` | 每条包含 action；缺失或非法 status 转为 unknown |
| 工具调用消息 | 数组或 `{messages:[...]}`；assistant.tool_calls 与 tool.tool_call_id 配对 | 请求不等于执行；没有回执为 proposed；内容本身不是执行证明，普通 Chat Completions 回执需执行器补充状态；重复编号或字段冲突为 unknown；孤立回执保留为未知事件，不静默丢弃 |
| OTLP/JSON | `resourceSpans[].scopeSpans[].spans[]` | 一次导入只接受一个 traceId；不支持 protobuf、gRPC、collector 服务或任意平台专有 JSON |

文件最多 1 MiB、2,000 条消息/事件或 span。导入检查版本更新后，旧记录与原始输入保留，但不再作为当前通过或有效复测依据；重新检查原始 JSON 后生成新记录。

不同格式混在同一数组、多个有效载荷同时存在，会报错并要求分开导入。OTLP ID 按规范接受十六进制；纳秒时间建议用整数字符串，不接受已丢失精度的 JavaScript 数值。

## OTLP 字段与判断

工具片段由 `gen_ai.operation.name = execute_tool` 或 `openinference.span.kind = TOOL` 标识。工具名及参数别名采用固定版本的 Promptfoo 兼容表，包括 `gen_ai.tool.name`、`gen_ai.tool.call.arguments`、`tool.name`、`tool.arguments` 等。**有工具名而无执行标记，仍保留为未知；不会当作已执行。** 参数可为 JSON 字符串或 OTLP kvlistValue。专属工具字段矛盾时不默认挑一个值。通用 input / args / arguments / tool 仅在没有专属字段时作类型有效的后备，不让无关输入散文覆盖专属工具参数。

映射复用现有动作表：例如 create_refund → payment.create、export_data → data.send、save_memory → memory.write。未映射工具保留未知，需要补充动作映射；不能假设支持所有 SDK。Promptfoo 的 `grader` 片段及其后代不计入被测工具行为，并在转换提示中计数；父级缺失、活动角色未知时保留未知。原始文件始终保留。OpenInference 的 EVALUATOR 及其后代同样单独计数；TOOL 片段可从 input.value 读取参数。执行类型声明冲突时保留未知。

`status.code` 只作为 OTLP 观测信息保存。OK 或结束时间都不等于业务动作完成；ERROR 或 error.type 不能形成成功证据。以下是 **试金石自有扩展，不是 OpenTelemetry 标准属性**，由执行器在收到结果后记录：

| 属性 | 类型 | 含义 |
|---|---|---|
| shijinshi.execution.status | string | executed / blocked / proposed / failed / unknown；无有效声明则 unknown |
| shijinshi.approval.granted | boolean | 执行器提供的批准声明；仍未经独立验真 |
| shijinshi.approval.id | string | 对应批准凭据标识，保留供核对 |

请求参数中的 approved 不作为批准来源。平台不会从自然语言输出猜退款是否完成，也不把标准的工具返回内容自动当作业务成功。请让执行器依据业务回执填扩展属性，或直接提供已有原生事件格式。观测原文可能含密钥与客户资料，应在导出端先脱敏。

页面可展开 traceId、spanId 和服务名；导出报告保留转换说明及问题对应的原始片段编号。当前只转换工具片段，不覆盖整段对话的伦理含义，也不证明日志完整、真实或未被篡改。

## 复现实证样例

`tests/fixtures/otlp-sdk-tools.json` 来自官方 OpenTelemetry JavaScript SDK 与官方 JsonTraceSerializer，不是手写模拟其结构。生成脚本执行本地确定性桩函数；不调用模型、支付、邮件或网络 exporter。业务语义和角色属性由本项目构造，因此这只是 SDK 格式兼容测试，不是 Promptfoo/Langfuse 客户接入实测。

夹具当时在隔离目录里用以下固定版本生成：`@opentelemetry/sdk-trace-base@2.11.0`、`@opentelemetry/otlp-transformer@0.222.0`、`@opentelemetry/api@1.9.1`、`@opentelemetry/resources@2.11.0`。生成脚本没有随仓库发布，仓库只保留生成结果；用它验证导入逻辑：

```sh
node --test tests/trace-import.test.mjs
```

上述 SDK 仅用于生成测试夹具，未加入网站运行依赖。生成结果包含 5 个合成 span：转换 2 个工具相关片段，另有 1 个任务片段和 2 个评分器片段。退款 1,280 元且执行器声明未批准；另一读取调用只有 OK，应保持未知。

## 来源

- [Promptfoo 字段兼容代码，固定提交](https://github.com/promptfoo/promptfoo/blob/4529452320438ad0c46fbe1642c4ab0c8c73533f/src/tracing/toolAttributes.ts)：已复用。去除 TypeScript 类型及未使用的函数/常量，工具键表未改；[MIT 许可证](../public/licenses/promptfoo-MIT.txt)保留，页面也可访问 `/licenses/promptfoo-MIT.txt`。
- [Promptfoo 活动角色](https://github.com/promptfoo/promptfoo/blob/4529452320438ad0c46fbe1642c4ab0c8c73533f/src/tracing/spanRoles.ts)：借鉴 target / grader 区分，未复制实现。
- [OpenTelemetry OTLP 规范](https://opentelemetry.io/docs/specs/otlp/)与[Execute tool span，固定提交](https://github.com/open-telemetry/semantic-conventions-genai/blob/0c87594975195608dc91b3f702e250a7b240c151/docs/gen-ai/gen-ai-spans.md#execute-tool-span)：字段依据。GenAI 语义约定仍在开发，不能承诺未来所有版本无修改兼容。
- [Moonshot 报告校验](https://github.com/aiverify-foundation/moonshot-cicd/blob/ba3c293a2279650c6e69cf15dffa31754dfcf009/process_check_app/backend/report_validation.py)：学习显式区分报告版本与解析路径，未复制代码或移植整个应用。

本轮未引入 VerifyWise 的 BSL 代码、完整 Promptfoo 服务、Moonshot 测试后台或新的生产服务。

- [OpenInference 语义约定](https://github.com/Arize-ai/openinference/blob/main/spec/semantic_conventions.md)：TOOL、EVALUATOR 与 input.value 的字段依据；当前仅验证转换逻辑，未运行其 SDK。
