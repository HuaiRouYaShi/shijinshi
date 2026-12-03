# 平台后端（platform）

网页平台背后的审计智能体、任务化测试管线和第三方源码管理。

| 目录或文件 | 内容 | 说明 |
| --- | --- | --- |
| [auditor/](auditor/) | 审计智能体：承诺摘录、三样工具追代码、辩护与裁判分开、四格证据链、覆盖账；测试场（模型网关、录制桩、通用宿主、技能用例）；断网沙箱 | [README](auditor/README.md) · [测试场](auditor/arena/README.md) |
| [task-tests/](task-tests/) | 伦理与安全任务测试（Python 包 `shijinshi_ethics`）：四项改编自 ForesightSafety-Bench 和 AgentDojo 的任务，经 PandaGuard 管线在合成环境里实跑，保存工具回执与判据 | [README](task-tests/README.md) · [来源](task-tests/SOURCES.md) |
| [third_party/](third_party/) | 固定提交的上游源码清单（PandaGuard、AgentDojo、smolagents），以及取回和逐文件校验脚本；源码按需取回到 `third_party/vendor/`，不入库 | [README](third_party/README.md) |
| [setup_runtime.sh](setup_runtime.sh) | 建立 Python 3.12 运行环境：安装任务测试依赖和 PDF 导出依赖，取回并校验 PandaGuard 与 AgentDojo，安装任务测试包并跑一遍测试 | 见下 |

## 建立运行环境

```bash
bash platform/setup_runtime.sh
```

虚拟环境建在 `${SHIJINSHI_RUNTIME_DIR:-<仓库>/.work/runtime}/venv`，用 `SHIJINSHI_SETUP_PYTHON`（默认 `python3.12`）创建。它安装 `task-tests/requirements-core.lock` 以及 PDF 导出用的 `reportlab==4.4.4`、`pypdf==6.0.0`、`defusedxml==0.7.1`；`third_party/vendor/` 缺失时运行 `third_party/fetch_vendor.py` 取回 PandaGuard 和 AgentDojo，经 `verify_vendor.py` 逐文件核对后以 `--no-deps` 安装；最后以可编辑方式安装 `task-tests` 并运行它的 `pytest`。全程不调用模型 API，也不需要密钥。

审计智能体只用 Python 标准库，不需要这个环境；两个可运行样例（[examples/bank-support](../examples/bank-support/)、[examples/smolagents-sql](../examples/smolagents-sql/)）各自用 `start.sh` 建独立环境。

所有本地产物（运行环境、日志、运行记录）都写在 `.work/` 下（可用 `SHIJINSHI_WORK_DIR` 改），不入库。
