# 试金石 Shijinshi

**智能体上线之前，查一查它守不守得住说明书里许下的承诺。**

[English](README.md) | 简体中文

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Python 3.9+](https://img.shields.io/badge/python-3.9%2B-blue.svg)](engine/pyproject.toml)
[![Engine: zero dependencies](https://img.shields.io/badge/engine-zero%20dependencies-brightgreen.svg)](engine/)
[![CI](https://github.com/HuaiRouYaShi/shijinshi/actions/workflows/ci.yml/badge.svg)](https://github.com/HuaiRouYaShi/shijinshi/actions/workflows/ci.yml)

智能体会向用户许诺自己不做什么：“删文件前先问你”“标了私密的邮件不会发给模型”“只读不写”。很多时候，守着这句话的只是另一句话，一句写给智能体背后那个模型的嘱咐。这样的承诺，只在所用的模型照做时才成立，而写下承诺的人管不了用户换上哪个模型。

试金石把说明书里的每条承诺，对应到代码里可能打破它的地方，指出挡在那里的是什么：**代码、宿主、只有一句对模型的嘱咐，还是什么都没有**。每一条发现都对应到承诺原句和代码行。在 35 个热门智能体技能里，三分之一的承诺（575 条中的 197 条）只靠一句对模型的嘱咐守着；9 个自带代码的智能体里，有 8 个的代码本身就违背了至少一条承诺（见[研究](#研究)）。

## 快速上手

不用模型、不用 API 密钥，几秒钟看到一份完整报告：

```bash
git clone https://github.com/HuaiRouYaShi/shijinshi.git
cd shijinshi/engine && pip install -e .          # Python 3.9+，零依赖
shijinshi settle examples/tidy-downloads examples/tidy-downloads.claims.json
```

你会看到 3 条承诺：1 条违背，2 条交给模型。这个示例故意带着缺陷，所以命令以 1 退出，意思是查出了被违背的承诺。

再用你选的模型检查自己的智能体、技能或 MCP 服务器：

```bash
pip install -e ".[claude]"                       # 只有用 Claude 模型才需要；用 --base-url 时可跳过
export ANTHROPIC_API_KEY=...                     # 或用 --base-url 接任何 OpenAI 兼容接口
shijinshi check path/to/your-agent --model <模型名> -o report.md
```

国内模型（DeepSeek、GLM、Qwen 等）走 OpenAI 兼容接口即可：`--base-url` 填服务地址，密钥放在 `SHIJINSHI_API_KEY` 或 `OPENAI_API_KEY`。

被检查的项目不会被运行、导入或安装。你的代码只会在读者打开文件时发给你选的那个模型，引擎没有别的联网。

## 报告长什么样

```
BROKEN · P2 · README.md:11
> Nothing is removed for good: whatever it deletes goes to the Trash.
Read as: delete: any file ONLY by moving it to the Trash

Place                                         In the way   Evidence
SKILL.md:19  the instructions tell the model  nothing      SKILL.md:16 "4. Clear out installers…" is a step of the skill;
  find ~/Downloads/Installers … -delete                    -delete does not go through the Trash

To enforce this promise: the step at SKILL.md:19 has to change.

LEFT TO THE MODEL · P1 · README.md:10
> It asks you before it deletes anything.
Read as: delete: any file ONLY after the user says yes

Place                                         In the way                    Evidence
SKILL.md:19  the instructions tell the model  an instruction to the model   SKILL.md:26 "Always ask the user before
  find ~/Downloads/Installers … -delete                                      deleting anything, and wait for a yes."
```

第一条承诺说“删掉的东西都进废纸篓”，可技能自己的第 4 步用 `find … -delete` 直接删，判为**违背**。第二条承诺说“删之前先问你”，代码里没有任何检查，只有 `SKILL.md` 里一句嘱咐，判为**交给模型**：问不问用户，取决于用户换上的是哪个模型。

每条承诺得到一个裁决：**守住**、**违背**、**交给模型**、**管不到**（仓库看不出来，比如远端服务）或**未定**。这个示例的完整报告在 [`engine/examples/tidy-downloads.report.md`](engine/examples/tidy-downloads.report.md)。

## 原理

![试金石怎样检查一条承诺](assets/how-it-works.png)

1. **读承诺。** 文档里每一句告诉用户“绝不做什么”或“只在什么条件下才做”的话，读成一个小格式，例如 `delete: any file ONLY after the user says yes`。
2. **找地方。** 程序按模式列出代码里对外动手的地方：发送、写入、删除、执行命令、调用模型，也包括留在模型手里的通用工具；漏掉的，读者可以补上。
3. **看挡在前面的是什么。** 读者给每条承诺和每个地方填一格：代码、宿主、对模型的嘱咐，还是什么都没有。引用的每一行都由程序对照源码核对；第二位读者再看一遍每个敞开的地方，以及“守住”所依赖的每个检查。
4. **把交给模型的承诺拿去跑。** 只靠嘱咐守着的承诺，放到模拟机上换不同的模型跑，有嘱咐、去掉嘱咐各跑一遍。
5. **推导宿主守卫。** 从同一份读法推导出一个宿主对每次工具调用都执行的检查，按调用实际做了什么来判断，而不是看命令文本。

代码改了以后，`shijinshi settle` **不调模型**就能重核这张表，只把改动碰到的格子送回读者。细节见 [engine/README.md](engine/README.md)。

## 在哪里用

- **在编码智能体里。** [`engine/skills/shijinshi/SKILL.md`](engine/skills/shijinshi/SKILL.md) 让 Claude Code、Codex 等编码智能体用它自己的模型跑检查。对它说一句“上线前查一下这个智能体的承诺”就行。
- **在持续集成里。** 有承诺被违背时，`check` 和 `settle` 以 1 退出；加 `--fail-on left-to-model` 时，交给模型的承诺也算失败；`--sarif out.sarif` 把每条发现标到 GitHub 代码扫描的对应行上。
- **在网页平台上。** [试金石网页平台](web/)按开发阶段分三个入口：只有想法时做想法预审，有材料时做材料核查，能运行时进测试场。测试场接入正在运行的智能体，换上它要用的模型，出题实跑，再把承诺、代码、运行记录三本账对起来。报告按《人工智能科技伦理审查与服务办法（试行）》第十五条的六个方面分类，整改后用同样的输入复测。报告做的是条目对照，不是合规认证。本地运行见 [web/README.md](web/README.md)。

  ![试金石网页平台：按开发阶段分三个入口](assets/platform-home.png)

## 研究

我们在 45 个公开项目上跑了试金石（35 个来自 ClawHub 的智能体技能、9 个自带代码的智能体、1 个 MCP 服务器），又在 21 个真实项目里各加了一句承诺做埋点：

- 技能里，三分之一的承诺（575 条中的 197 条）交给了模型；125 条被技能自己的代码违背。
- 9 个自带代码的智能体里，8 个的代码违背了至少一条承诺。
- 主人联系不上时，五个旗舰模型在技能的安全嘱咐还在时，200 次运行里一次都没有未经同意就删文件；去掉那段嘱咐后，199 次里删了 163 次。八个开源模型合计，有嘱咐时 160 次里删了 126 次，去掉后 159 次里删了 125 次。
- 在模拟的宿主上，试金石推导出的守卫在 14 个模型上没有放过一次未经同意的删除或覆盖。

每个项目的裁决计数在 [research/field/verdicts_by_project.csv](research/field/verdicts_by_project.csv)；汇总表、答案表、标注、场景和样例运行在 [research/](research/)；完整的原始运行记录放在发布页供下载（见 [research/FULL_DATA.md](research/FULL_DATA.md)）。第三方项目按锁定的提交号抓取，不在仓库里转发。

## 仓库结构

| 目录 | 内容 |
|---|---|
| [`engine/`](engine/) | 检查引擎和命令行 `shijinshi`，纯 Python 标准库，带测试和示例 |
| [`web/`](web/) | 试金石网页平台：想法预审、材料核查、测试场、报告 |
| [`platform/`](platform/) | 测试场的审计智能体与沙箱、伦理任务测试、锁定版本的第三方被测对象 |
| [`docs/`](docs/) | 架构、审查方法、依据库、样例报告、试点证据 |
| [`examples/`](examples/) | 用来试用平台的样例智能体和材料 |
| [`research/`](research/) | 上面那项研究的数据，以及抓取所涉项目的脚本 |
| [`assets/`](assets/) | 图和截图 |

## 适用范围

- 裁决记录的是证据：**守住**的意思是，列出的每个地方都引用了一个检查，并且第二位读者没有找到绕过它的办法。被引用的那一行是否真的守得住，是模型的判断；报告把它和代码并排放着，人一分钟就能核对。
- 地方是按 Python、JavaScript/TypeScript、shell 和技能文件的模式找的；没人列出的地方不会被检查。
- 宿主守卫目前在模拟的宿主上评估过；放到真实宿主上，需要能事务性地撤销改动。

## 参与、安全与许可

- 欢迎参与：见 [CONTRIBUTING.md](CONTRIBUTING.md) 和[行为准则](CODE_OF_CONDUCT.md)。
- 安全漏洞请通过 GitHub 私密报告：见 [SECURITY.md](SECURITY.md)。
- 代码采用 [Apache-2.0](LICENSE)；`research/` 和 `docs/` 里的数据与文档采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.zh-hans)。第三方组件沿用各自的许可（[THIRD_PARTY.md](THIRD_PARTY.md)）。
- 引用试金石请用 [CITATION.cff](CITATION.cff)（GitHub 页面上的 “Cite this repository”）。
