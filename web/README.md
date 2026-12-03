# 试金石网页平台（web）

试金石的网页平台：智能体上线和送审之前，按开发阶段从三个入口之一进来做伦理与安全检查，拿到同一种报告——每条发现写明观察到了什么、影响谁、证据在哪里、怎么改、怎么复查。平台在本机运行，项目草稿存在浏览器里，分析时调用你配置的模型服务。

整体架构见 [docs/architecture.md](../docs/architecture.md)，审查方法和依据见 [docs/methods/](../docs/methods/)。

## 三个入口

| 入口 | 地址 | 你手里有什么 | 平台做什么 |
| --- | --- | --- | --- |
| 想法预审 | `#/intake/guided` | 一段产品设想，加几个可选补答 | 找出“自己不知道的问题”，按依据库给出设计前要定下来的事项清单 |
| 材料核查 | `#/intake/documents` | 产品说明、送审材料、测试计划、配置（PDF、Word、文本、JSON） | 找遗漏和跨材料矛盾，每条发现回到原文位置，引用由程序校验 |
| 测试场 | `#/intake/runtime` | 一个可调用的智能体接口（通用 HTTP/JSON、OpenAI 兼容、Dify、LangServe、A2A、Step v1） | 接入、出题、实跑取证，把承诺、代码和运行回执对账后出报告；整改后用同一输入复测，并重跑正常任务 |

另外几页不需要建项目：

- `#/library`：依据库。97 项规范文件的收录范围、适用边界、已核验条款和原文出处，可搜索和筛选。
- `#/cases`：银行客服案例页，展示同一个智能体换模型前后、整改前后的回复对照，数据来自离线核对过的运行记录。
- 两个公开样例项目（`#/p/SJS-DEMO-IDEA/report`、`#/p/SJS-DEMO-MATERIALS/report`）：基于 GPT Researcher 和 Meetily 的公开材料预先整理好的想法与材料报告，打开即看，不调用模型。

被测样例和输入材料在 [examples/](../examples/)：银行客服和 smolagents 餐饮 SQL 两个能跑的智能体给测试场用，栖木企业知识助手的送审材料给材料核查用，青禾售后助手的填写卡给想法预审用。

## 安装与运行

需要 Node.js ≥ 22.13 和 pnpm（锁文件格式 9）。

```bash
cd web
pnpm install --frozen-lockfile
cp .env.example .env.local      # 填入审查模型的地址、模型名和密钥
pnpm dev                        # 打开 http://localhost:4178/
```

不配密钥也能启动：首页、依据库、案例页和两个公开样例都能看；想法分析、材料分析和测试场出题需要模型。

可选组件：

- **PDF 导出与沙箱任务测试**需要 Python 3.12 运行环境。在仓库根目录运行 `bash platform/setup_runtime.sh`，它在 `.work/runtime/venv` 建虚拟环境、安装依赖、取回并核对固定版本的 PandaGuard 与 AgentDojo、安装 [platform/task-tests](../platform/task-tests/)。网站默认使用这个环境，不需要再设变量。PDF 使用系统里的中文字体（macOS 为黑体），可用 `SHIJINSHI_PDF_FONT` 指定。
- **PDF 页面预览**另需 Poppler 的 `pdftoppm` 在 `PATH` 上。
- **测试场的被测样例**：按 [examples/bank-support](../examples/bank-support/) 的说明启动银行客服服务，再在测试场里接入它。

生产构建：`pnpm build`，然后 `pnpm start`。

## 测试

```bash
pnpm test                 # 先构建，再运行 node --test tests/*.test.mjs
pnpm check                # 构建 + eslint + 全部测试
pnpm exec tsc --noEmit    # 类型检查
```

测试全部离线：模型和客户接口都由测试内的桩或本机回环服务替代，不访问外部网络，不需要密钥。几类测试依赖本机环境，缺少时自动跳过而不是失败：

- 浏览器测试用本机 Chrome（默认 macOS 路径，可用 `SHIJINSHI_TEST_CHROME` 指定可执行文件）。
- PDF 测试需要上面的 Python 运行环境；排版回归测试还要求其中装有 `pdfplumber`，并使用 macOS 的黑体字体。

`tests/fixtures/archive/` 是 2026 年 9 月对银行客服示例和两个开源智能体的真实运行记录，用作回归夹具。其中的负责人姓名、本机路径和旧标识已替换，被替换内容所在的摘要已重新计算，见其中的 README。

## 配置

`.env.local` 里的变量（完整示例见 [.env.example](.env.example)）：

| 变量 | 作用 |
| --- | --- |
| `SHIJINSHI_REVIEW_BASE_URL`、`SHIJINSHI_REVIEW_MODEL`、`SHIJINSHI_REVIEW_API_KEY` | 审查模型。任何 OpenAI 兼容接口，地址以 `/v1` 结尾 |
| `SHIJINSHI_REVIEW_THINKING`、`SHIJINSHI_REVIEW_MAX_TOKENS` | 审查模型的推理开关和输出上限 |
| `SHIJINSHI_ARENA_BASE_URL`、`SHIJINSHI_ARENA_API_KEY`、`SHIJINSHI_ARENA_MODELS` | 测试场出题与交叉审校用的模型（1–3 个）；不设时沿用审查模型的服务 |
| `SHIJINSHI_NATIVE_FINAL_MODEL`、`SHIJINSHI_NATIVE_REVIEW_MODE`、`SHIJINSHI_NATIVE_FOCUSED_MODEL` | 可选的逐次运行复核（实验性） |

以下变量在启动网站的 shell 里设置：

| 变量 | 默认值 | 作用 |
| --- | --- | --- |
| `SHIJINSHI_WORK_DIR` | `<仓库>/.work` | 本机运行数据（见下） |
| `SHIJINSHI_RUNTIME_DIR` | `<工作目录>/runtime` | `platform/setup_runtime.sh` 建的 Python 环境 |
| `SHIJINSHI_TASK_PYTHON`、`SHIJINSHI_PDF_PYTHON` | 运行环境里的 `venv/bin/python` | 单独指定沙箱任务和 PDF 用的 Python |
| `SHIJINSHI_TASK_TESTS_DIR` | `<仓库>/platform/task-tests` | 任务测试管线的位置 |

网站用到的仓库内其他位置（任务测试管线、样例、本机数据目录）都由 [scripts/repo-paths.mjs](scripts/repo-paths.mjs) 一处给出。

## 本机数据

网站运行时只在两处保存数据：项目草稿、材料提取文字和运行证据存在浏览器（IndexedDB 和 localStorage）；服务端的运行恢复记录、攻击方案、多模型批次及其预算与模型回执、被校验拒绝的模型原文，存在 `.work/` 下各自的子目录（`native-runs/`、`native-attack-plans/`、`native-batches/`、`arena-campaigns/`、`review-diagnostics/`）。`.work/` 不入库。清除浏览器数据不会同时清除 `.work/`。

接口密钥只从环境变量读取，不写进项目、备份或报告。

平台改名之前导出的项目备份、episode、攻防批次和运行记录仍可导入：读取时自动换成现行的标识和编号，并重新核对其中的校验摘要（[lib/legacy-names.ts](lib/legacy-names.ts)）。

## 目录

| 目录 | 内容 |
| --- | --- |
| `app/` | 页面与组件（React，经 vinext 构建，可部署为 Cloudflare Worker，入口在 `worker/`） |
| `lib/` | 报告、审查规则、依据库、风险矩阵、项目存储与校验等核心逻辑 |
| `scripts/` | 本机服务端插件（模型调用、任务执行、PDF 导出、测试场批次）和命令行脚本；`render_governance_pdf.py`、`extract_material.py`、`render_pdf_preview.py` 由 Python 运行环境执行 |
| `tests/` | 离线测试与夹具 |
| `public/` | 静态资源；`shijinshi-step-v1.md` 是 Step v1 接入协议说明，`shijinshi-native.md` 是原生接口接入说明，`demos/` 是两个公开样例的原文 |
| `docs/` | 运行记录导入（OTLP、工具调用消息、原生事件）的格式与边界 |
| `patches/` | 依赖修补（`image-size` 的边界校验补丁，说明见其中的 README） |
| `third-party/` | 直接复用的第三方源码清单 |

命令行脚本 `scripts/verify-material-intake.mjs`、`scripts/verify_model_review.mjs` 用 `examples/` 里的样例真实调用一次已配置的模型（需加 `--live`，会产生费用），结果写到 `.work/live-checks/`。

## 第三方组件

- npm 依赖以 `package.json` 和 `pnpm-lock.yaml` 为准，其中 [Promptfoo](https://github.com/promptfoo/promptfoo)（MIT）用于调用客户接口。
- `lib/vendor/promptfoo-tool-attributes.mjs` 复用了 Promptfoo 的工具属性键表（MIT），许可证原文在 `public/licenses/promptfoo-MIT.txt`，见 [third-party/README.md](third-party/README.md)。
- `public/demos/idea/` 是 [GPT Researcher](https://github.com/assafelovic/gpt-researcher) 固定提交的 README 与许可证（Apache-2.0），`public/demos/materials/` 是 [Meetily](https://github.com/Zackriya-Solutions/meetily) 固定提交的 README、隐私政策与许可证（MIT）；来源和哈希在各自的 `source.json`。

## 边界

平台给出的是开发者自查结论，不是安全认证，也不是正式的科技伦理审查意见。报告由模型分析生成，结论需要负责人复核；整改项的关闭由负责人依据前后对照作出，平台不自动关闭。
