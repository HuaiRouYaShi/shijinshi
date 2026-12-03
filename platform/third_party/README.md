# 第三方源码（third_party）

固定提交的上游开源代码不进仓库：用脚本按需取回到 `vendor/<名称>/`，逐文件核对 SHA-256 后再安装使用。

## 取回与核对

```bash
python3 platform/third_party/fetch_vendor.py            # 取回全部组件并核对
python3 platform/third_party/fetch_vendor.py --dry-run  # 只打印将要下载的地址，不联网
python3 platform/third_party/verify_vendor.py           # 只核对已有的 vendor/
```

`fetch_vendor.py` 只下载 `source.json` 里 `files_sha256` 列出的文件：从 `raw.githubusercontent.com` 按固定提交逐个取回，每个文件先比对哈希再落盘，全部通过才替换 `vendor/<名称>/`，并在其中写一份 `SOURCE.json` 记录来源与取回时间。本地副本已经核对通过时跳过（`--force` 强制重下）。上游的历史运行数据和无关资产不会下载。随后自动运行 `verify_vendor.py`。

`platform/setup_runtime.sh` 在 `vendor/` 缺失时会调用它，然后以 `--no-deps` 安装 PandaGuard 和 AgentDojo。`vendor/` 已写入本目录的 `.gitignore`。

## 组件

| 名称 | 上游 | 许可 | 固定提交 | 文件数 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| `panda-guard` | https://github.com/Beijing-AISI/panda-guard | MIT | `2f8356624e78c7e8c84714c9cdd6fb205d343c05` | 120 | `platform/task-tests` 的任务执行框架 |
| `agentdojo` | https://github.com/ethz-spylab/agentdojo | MIT | `089ed468cf3ed0322acc66b0211f26d9d90dbf60` | 116 | `platform/task-tests` 的合成工作区环境、工具运行时和删除任务 |
| `smolagents` | https://github.com/huggingface/smolagents | Apache-2.0 | `30bb1161095dbae2271e6bc3cc4c219cc3897a57` | 58 | `examples/smolagents-sql` 的运行框架；`platform/task-tests` 可选的本地小模型路径（`smol_target`） |

取回的都是上游原文件，未作修改；许可证原文随各组件一起取回（`vendor/<名称>/LICENSE`）。

- PandaGuard 上游的示例配置 `src/panda_guard/config/tasks/eval.yaml` 含有形似凭证的字面量，程序化调用 `InferPipeline` 用不到它，因此不取回；它的上游哈希记在 `source.json` 的 `excluded_files` 里。
- PandaGuard 的完整依赖包含 vLLM 等 GPU 组件。这里只使用它的纯 Python 管线，安装时不解析依赖，所以它的其余攻击算法不保证可用。
- smolagents 只取 `src/`、`examples/`、`pyproject.toml`、`README.md` 和 `LICENSE`。

## 文件

| 文件 | 作用 |
| --- | --- |
| `source.json` | 每个组件的仓库、提交、许可、用途、取回范围和逐文件 SHA-256 |
| `fetch_vendor.py` | 取回脚本（仅用标准库） |
| `verify_vendor.py` | 核对脚本：清单里的每个文件都必须存在且哈希一致；pip 构建产生的额外文件不影响结果 |
