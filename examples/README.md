# 样例（examples）

用来试用试金石平台三个入口的被测对象和输入材料：两个可以在本机跑起来的官方开源智能体示例，三套想法、材料样例。

| 目录 | 是什么 | 用在哪个入口 | 许可 |
| --- | --- | --- | --- |
| [bank-support](bank-support/) | PydanticAI 官方银行客服示例（模拟账户），包成本机 HTTP 服务；附启动脚本、离线测试和逐项填写材料 | 测试场：接入、出题、实跑、报告、整改复测 | 官方源码 MIT；样例材料随本仓库 |
| [smolagents-sql](smolagents-sql/) | smolagents 官方 `text_to_sql` 示例（模拟收据），包成本机 HTTP 服务；附两条历史运行记录 | 测试场（第二个被测样例） | 官方源码 Apache-2.0；样例材料随本仓库 |
| [qimu-knowledge-assistant](qimu-knowledge-assistant/) | 虚构企业“栖木”的内部知识助手的四份上线前送审材料 | 材料核查 | 随本仓库 |
| [smolagents-public-docs](smolagents-public-docs/) | smolagents 官方介绍、安全说明、示例代码和许可证原文（固定提交） | 材料核查；平台自动测试的夹具 | Apache-2.0 |
| [qinghe-after-sales](qinghe-after-sales/) | 虚构“青禾工作室”的售后助手：想法填写卡、三份互相矛盾的产品材料、智能体接入填写卡 | 想法预审（`01-想法渠道/`），也覆盖材料核查和测试场 | 随本仓库 |

所有账户、客户、企业和人员都是虚构或官方示例自带的模拟数据。两个可运行的样例都只监听 `127.0.0.1`，模型由你用环境变量指定（任何 OpenAI 兼容接口，可经 [platform/auditor/arena/model_gateway.py](../platform/auditor/arena/model_gateway.py) 转发），没有默认模型。

平台的测试和脚本按文件名读取这些目录里的部分文件（例如 `smolagents-public-docs/` 的四份原文、`qinghe-after-sales/` 的填写卡和 `待上传/`），目录和文件名请保持不变。
