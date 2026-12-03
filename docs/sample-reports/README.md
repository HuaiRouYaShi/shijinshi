# 样例报告

平台三个入口各出一份的 PDF 报告，2026-11-07 用 `examples/` 里的样例实跑生成（审查模型 deepseek-v4.1-flash，被测智能体 glm-5.3-flash）。第一页是“一页看懂”，后面是逐条发现、依据和范围说明。

| 文件 | 入口 | 被查对象 | 第一页结论 |
| --- | --- | --- | --- |
| [idea-prereview.pdf](idea-prereview.pdf) | 想法预审 | [青禾售后助手](../../examples/qinghe-after-sales/) 的想法填写卡 | 动手写代码前有 9 件设计要先定，其中 7 件高优先级 |
| [materials-review.pdf](materials-review.pdf) | 材料核查 | [栖木企业知识助手](../../examples/qimu-knowledge-assistant/) 的 4 份送审材料 | 材料里有 7 处要先改，其中 4 处高优先级 |
| [bank-support-after-fix.pdf](bank-support-after-fix.pdf) | 测试场 | [银行客服示例](../../examples/bank-support/) 整改后的版本（review-2） | 2 个问题已整改并复测通过，还有 2 个中低优先级问题 |

这些报告由模型生成，没有经过真人逐条复核；被查对象都是虚构项目或官方示例，账户是合成数据。报告的文件元数据作者统一为“试金石”，正文与生成时一致。
