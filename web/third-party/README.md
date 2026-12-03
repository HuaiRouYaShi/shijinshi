# 本轮直接复用的源码

| 上游 | 固定版本 | 本地文件 | 修改 | 许可证 |
|---|---|---|---|---|
| promptfoo/promptfoo | 4529452320438ad0c46fbe1642c4ab0c8c73533f | lib/vendor/promptfoo-tool-attributes.mjs | Node stripTypeScriptTypes transform 去除类型；移除未使用的函数及命令/搜索常量；工具键表保持原样 | MIT，Copyright (c) Promptfoo 2025；public/licenses/promptfoo-MIT.txt |

上游原文件：src/tracing/toolAttributes.ts。网站客户端仅引入属性键表。OTLP 解析、结果判断、父子片段处理由 试金石实现；不得把它们描述成 Promptfoo 已为本项目验证的能力。

本表只列 2026-09-11 本轮直接纳入的源码，不替代 package lock 或项目原有的第三方来源记录。OpenTelemetry SDK 为隔离目录中的测试依赖，版本及复现方法见 docs/trace-import.md。未复制 Moonshot、VerifyWise 源码。
