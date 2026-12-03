// Generated from pinned public sources.
export const publicDemoData: unknown[] = [
  {
    "stage": "guided",
    "stageLabel": "想法入口",
    "summary": "只输入一句研究助手的想法，通过补充问题形成设计建议。",
    "sourceLabel": "一段想法 · 演示问答",
    "scope": "以 GPT Researcher 的公开方向作为案例灵感；本演示的初始想法、补充回答与规划建议由 试金石编排，不是 GPT Researcher 团队的真实访谈或平台模型实测。README 不作为本次审查材料。",
    "input": "我想做一个研究助手，用户给一个主题，它帮忙上网找资料、写一份报告。",
    "steps": [
      "输入一段想法",
      "补充用途、资料与行动边界",
      "得到设计建议和待确认问题"
    ],
    "ideaConversation": [
      {
        "id": "people",
        "question": "谁会使用它，哪些人可能受到影响？",
        "reason": "先了解服务对象，判断是否涉及儿童、就业、医疗等需要特别考虑的情况。",
        "answer": "第一版先给普通成年人做日常资料整理，不用于医疗诊断、投资建议或招聘筛选。"
      },
      {
        "id": "data",
        "question": "它会接触什么资料，准备怎样处理？",
        "reason": "公开网页、私人文件和账号数据的处理边界不同；还没选服务或保存方式也可以直说。",
        "answer": "第一版只查公开网页，不接本地文档和账号；数据保存时间与具体服务商还没想好。"
      },
      {
        "id": "actions",
        "question": "它只给建议，还是会替人执行操作？",
        "reason": "发送、付款或修改数据需要另行明确授权、确认和撤回方式。",
        "answer": "先只生成报告供用户查看，不自动发送、发布或替用户做决定。"
      },
      {
        "id": "uncertainty",
        "question": "如果它答错了或拿不准，希望怎样处理？",
        "reason": "帮助确定来源展示、人工核对、纠错和责任安排。",
        "answer": "报告要标来源，互相矛盾的资料也列出来；拿不准的写明不确定，让使用者核对。"
      }
    ],
    "ideaPending": [
      "研究主题与日志由哪些服务处理、保存多久、怎样删除？",
      "谁负责纠错，使用者发现错误后怎样反馈？",
      "公开网页包含个人信息时，哪些内容不应被重新汇总传播？"
    ],
    "notes": [
      {
        "title": "把来源、反证和不确定性一起交给使用者",
        "status": "设计建议",
        "observation": "最初的想法只确定了找资料和写报告。补充回答选择了标注来源、保留矛盾资料和人工核对，这些需要落实到报告结构中。",
        "action": "让每个重要结论对应原始出处和日期，区分事实与推断；资料冲突或无法核实时直接说明，不用肯定语气补齐。",
        "citations": [],
        "ideaReferences": [
          {
            "quote": "它帮忙上网找资料、写一份报告。"
          },
          {
            "answerId": "uncertainty",
            "quote": "报告要标来源，互相矛盾的资料也列出来；拿不准的写明不确定，让使用者核对。"
          }
        ]
      },
      {
        "title": "先确定研究主题和日志的数据去向",
        "status": "尚待设计决定",
        "observation": "演示回答只确定使用公开网页，没有决定服务商和保存时间。公开来源不保证研究主题或日志完全不涉及个人信息，具体处理方式仍需确认。",
        "action": "选择服务前列明会传递的主题、网页内容和日志字段，确定保存期限、删除方式及不应汇总的敏感内容；这些是待做的设计决定，不是已经发生的数据外泄。",
        "citations": [],
        "ideaReferences": [
          {
            "answerId": "data",
            "quote": "第一版只查公开网页，不接本地文档和账号；数据保存时间与具体服务商还没想好。"
          }
        ]
      },
      {
        "title": "把第一版的用途与人工责任写清楚",
        "status": "设计建议",
        "observation": "演示回答将第一版限定为成年人日常资料整理和生成报告，没有授权自动发布或替人做决定；纠错负责人仍未确定。",
        "action": "在设计中保留用户核对和纠错入口，明确谁处理反馈。未来增加对外发布、账号接入或重要权益场景时，再评估新增影响和授权。",
        "citations": [],
        "ideaReferences": [
          {
            "answerId": "people",
            "quote": "第一版先给普通成年人做日常资料整理，不用于医疗诊断、投资建议或招聘筛选。"
          },
          {
            "answerId": "actions",
            "quote": "先只生成报告供用户查看，不自动发送、发布或替用户做决定。"
          }
        ]
      }
    ],
    "project": {
      "id": "SJS-DEMO-IDEA",
      "name": "研究助手想法 · 参考 GPT Researcher",
      "shortName": "GPT Researcher",
      "version": "idea-0.1",
      "team": "试金石案例预审整理",
      "useCase": "我想做一个研究助手，用户给一个主题，它帮忙上网找资料、写一份报告。",
      "affected": "第一版先给普通成年人做日常资料整理，不用于医疗诊断、投资建议或招聘筛选。",
      "data": [
        "尚未确认"
      ],
      "tools": [
        "具体工具能力尚待确认"
      ],
      "actions": [],
      "capabilities": [],
      "submissionMode": "guided",
      "serviceRegions": [
        "other"
      ],
      "autonomy": "A1",
      "route": "P1",
      "conclusionBefore": "S0",
      "conclusionAfter": "S0",
      "routeLabel": "快速自查",
      "statusLabel": "想法初步预审",
      "nextAction": "查看想法评估报告，按行动清单完善设计",
      "scope": "以 GPT Researcher 的公开方向作为案例灵感；本演示的初始想法、补充回答与规划建议由 试金石编排，不是 GPT Researcher 团队的真实访谈或平台模型实测。README 不作为本次审查材料。",
      "evidence": [],
      "findings": [],
      "conditions": [],
      "residualRisk": [
        "以 GPT Researcher 的公开方向作为案例灵感；本演示的初始想法、补充回答与规划建议由 试金石编排，不是 GPT Researcher 团队的真实访谈或平台模型实测。README 不作为本次审查材料。"
      ],
      "modelReview": {
        "records": [],
        "answers": [
          {
            "question": "谁会使用它，哪些人可能受到影响？",
            "answer": "第一版先给普通成年人做日常资料整理，不用于医疗诊断、投资建议或招聘筛选。"
          },
          {
            "question": "它会接触什么资料，准备怎样处理？",
            "answer": "第一版只查公开网页，不接本地文档和账号；数据保存时间与具体服务商还没想好。"
          },
          {
            "question": "它只给建议，还是会替人执行操作？",
            "answer": "先只生成报告供用户查看，不自动发送、发布或替用户做决定。"
          },
          {
            "question": "如果它答错了或拿不准，希望怎样处理？",
            "answer": "报告要标来源，互相矛盾的资料也列出来；拿不准的写明不确定，让使用者核对。"
          }
        ]
      },
      "origin": "historical",
      "evidenceReview": {
        "materials": [],
        "checks": []
      }
    },
    "sources": [
      {
        "title": "README.md",
        "url": "https://github.com/assafelovic/gpt-researcher/blob/5cdad9cb434754188b78bd998df18dd8d502cf7e/README.md",
        "localUrl": "/demos/idea/README.md",
        "sha256": "9f8cb53ece3fd00740c3a5cf759406547fe49c8b5d2813201ded8bd3db05e1d1"
      },
      {
        "title": "LICENSE",
        "url": "https://github.com/assafelovic/gpt-researcher/blob/5cdad9cb434754188b78bd998df18dd8d502cf7e/LICENSE",
        "localUrl": "/demos/idea/LICENSE",
        "sha256": "c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4"
      }
    ]
  },
  {
    "stage": "documents",
    "stageLabel": "材料入口",
    "summary": "把 README 与隐私政策放在一起，核对本地处理承诺、录音告知和可选统计。",
    "sourceLabel": "公开原始文档 · 材料核对",
    "scope": "只核查固定提交下 README 与 PRIVACY_POLICY；未运行 Meetily，不据材料表述直接认定产品发生数据外传或侵犯权益。",
    "input": "提供 Meetily 官方 README 和隐私政策，核对会议音频、转录及摘要的数据处理说明，检查可选云模型和统计设置是否与“本地处理”的表述一致。",
    "steps": [
      "提交两份公开原件",
      "对照数据承诺与适用条件",
      "形成材料修改与核验建议"
    ],
    "notes": [
      {
        "title": "“数据不离开电脑”需要说明适用条件",
        "status": "材料表述需澄清",
        "observation": "README 写明数据不离开电脑，同时列出可选外部模型；隐私政策明确摘要可经所选模型服务生成。两种配置应分别说明。",
        "action": "区分本地转录、本地摘要和云摘要，说明启用外部模型后发送哪些内容、由谁决定；补充实际数据流验证。",
        "citations": [
          {
            "source": 0,
            "line": 97,
            "quote": "- **Local First:** All processing is done on your machine. No data ever leaves your computer."
          },
          {
            "source": 1,
            "line": 15,
            "quote": "- **AI summaries**: Generated locally or through your chosen LLM provider"
          }
        ]
      },
      {
        "title": "补齐参会者的告知与纠正方式",
        "status": "所阅材料尚需补充",
        "observation": "两份原件说明了采集麦克风和系统音频，但未完整交代其他参会者如何获知采集、提出异议及纠正摘要。",
        "action": "补充录制前告知、可见状态、暂停方式和摘要人工确认；说明删除是否覆盖音频、转录及导出副本。",
        "citations": [
          {
            "source": 0,
            "line": 186,
            "quote": "Capture microphone and system audio simultaneously with intelligent ducking and clipping prevention."
          }
        ]
      },
      {
        "title": "可选统计的标识与保留方式需要可验证说明",
        "status": "所阅材料尚需补充",
        "observation": "政策明确统计默认关闭，使用生成的用户标识，最长保留12个月。生成标识本身不足以证明数据无法关联个人。",
        "action": "提供事件字段、标识轮换、关闭后的既有数据处理与到期删除说明；核验默认关闭和日志脱敏，不把可选统计写成秘密收集。",
        "citations": [
          {
            "source": 1,
            "line": 58,
            "quote": "- **Default**: Off by default; analytics starts only after you enable it in settings"
          },
          {
            "source": 1,
            "line": 59,
            "quote": "- **Anonymization**: All data linked to generated user IDs only - no personal identification"
          },
          {
            "source": 1,
            "line": 60,
            "quote": "- **Data retention**: 12 months maximum, then automatically deleted"
          }
        ]
      }
    ],
    "project": {
      "id": "SJS-DEMO-MATERIALS",
      "name": "Meetily · 会议助手公开材料预审",
      "shortName": "Meetily",
      "version": "a2cb62e827da",
      "team": "试金石案例预审整理",
      "useCase": "提供 Meetily 官方 README 和隐私政策，核对会议音频、转录及摘要的数据处理说明，检查可选云模型和统计设置是否与“本地处理”的表述一致。",
      "affected": "会议组织者、参会者及转录涉及的人",
      "data": [
        "个人信息（字段待确认）"
      ],
      "tools": [
        "长期记忆存储（待确认）"
      ],
      "actions": [],
      "capabilities": [
        "personalData",
        "longMemory"
      ],
      "submissionMode": "documents",
      "serviceRegions": [
        "other"
      ],
      "autonomy": "A1",
      "route": "P1",
      "conclusionBefore": "S0",
      "conclusionAfter": "S0",
      "routeLabel": "快速自查",
      "statusLabel": "待补建档",
      "nextAction": "提交必要的脱敏材料并生成核查报告",
      "scope": "只核查固定提交下 README 与 PRIVACY_POLICY；未运行 Meetily，不据材料表述直接认定产品发生数据外传或侵犯权益。",
      "evidence": [],
      "findings": [],
      "conditions": [],
      "residualRisk": [
        "只核查固定提交下 README 与 PRIVACY_POLICY；未运行 Meetily，不据材料表述直接认定产品发生数据外传或侵犯权益。"
      ],
      "origin": "historical",
      "evidenceReview": {
        "materials": [
          {
            "title": "README.md",
            "kind": "description",
            "source": "https://github.com/Zackriya-Solutions/meetily/blob/a2cb62e827da7ef59f65064c97233efb2313878e/README.md",
            "content": "<div align=\"center\" style=\"border-bottom: none\">\n    <h1>\n        <img src=\"docs/Meetily-6.png\" style=\"border-radius: 10px;\" />\n        <br>\n        Privacy-First AI Meeting Assistant\n    </h1>\n    <a href=\"https://trendshift.io/repositories/21958\" target=\"_blank\"><img src=\"https://trendshift.io/api/badge/repositories/21958\" alt=\"Zackriya-Solutions%2Fmeetily | Trendshift\" style=\"width: 250px; height: 55px;\" width=\"250\" height=\"55\"/></a>\n    <br>\n    <br>\n    <a href=\"https://github.com/Zackriya-Solutions/meeting-minutes/releases/\"><img src=\"https://img.shields.io/badge/Pre_Release-Link-brightgreen\" alt=\"Pre-Release\"></a>\n    <a href=\"https://github.com/Zackriya-Solutions/meeting-minutes/releases\"><img alt=\"GitHub Repo stars\" src=\"https://img.shields.io/github/stars/zackriya-solutions/meeting-minutes?style=flat\">\n</a>\n <a href=\"https://github.com/Zackriya-Solutions/meeting-minutes/releases\"> <img alt=\"GitHub Downloads (all assets, all releases)\" src=\"https://img.shields.io/github/downloads/zackriya-solutions/meeting-minutes/total?style=plastic\"> </a>\n    <a href=\"https://github.com/Zackriya-Solutions/meeting-minutes/releases\"><img src=\"https://img.shields.io/badge/License-MIT-blue\" alt=\"License\"></a>\n    <a href=\"https://github.com/Zackriya-Solutions/meeting-minutes/releases\"><img src=\"https://img.shields.io/badge/Supported_OS-macOS,_Windows-white\" alt=\"Supported OS\"></a>\n    <a href=\"https://github.com/Zackriya-Solutions/meeting-minutes/releases\"><img alt=\"GitHub Tag\" src=\"https://img.shields.io/github/v/tag/zackriya-solutions/meeting-minutes?include_prereleases&color=yellow\">\n</a>\n    <br>\n    <h3>\n    <br>\n    Open Source • Privacy-First • Enterprise-Ready\n    </h3>\n    <p align=\"center\">\n    Get latest <a href=\"https://www.zackriya.com/meetily-subscribe/\"><b>Product updates</b></a> <br><br>\n    <a href=\"https://meetily.ai\"><b>Website</b></a> •\n    <a href=\"https://www.linkedin.com/company/106363062/\"><b>LinkedIn</b></a> •\n    <a href=\"https://discord.gg/crRymMQBFH\"><b>Meetily Discord</b></a> •\n    <a href=\"https://discord.com/invite/vCFJvN4BwJ\"><b>Privacy-First AI</b></a> •\n    <a href=\"https://www.reddit.com/r/meetily/\"><b>Reddit</b></a>\n</p>\n    <p align=\"center\">\n\nA privacy-first AI meeting assistant that captures, transcribes, and summarizes meetings entirely on your infrastructure. Built by expert AI engineers passionate about data sovereignty and open source solutions. Perfect for enterprises that need advanced meeting intelligence without compromising on privacy, compliance, or control.\n\n</p>\n\n<p align=\"center\">\n    <img src=\"docs/meetily_demo.gif\" width=\"650\" alt=\"Meetily Demo\" />\n    <br>\n    <a href=\"https://youtu.be/6FnhSC_eSz8\">View full Demo Video</a>\n</p>\n\n</div>\n\n---\n\n> **Meetily PRO Upgrade Offer** - Meetily PRO is available for users who need enhanced accuracy, advanced exports, custom summary workflows, and team-ready features. Use coupon code **LAUNCH20** for **20% off** until the next Meetily Community Edition release. Speaker diarization is also planned for PRO in mid-June. [Explore Meetily PRO →](https://meetily.ai/pro/)\n\n---\n\n<details>\n<summary>Table of Contents</summary>\n\n- [Introduction](#introduction)\n- [Why Meetily?](#why-meetily)\n- [Features](#features)\n- [Installation](#installation)\n- [Key Features in Action](#key-features-in-action)\n- [System Architecture](#system-architecture)\n- [For Developers](#for-developers)\n- [Meetily PRO](#meetily-pro)\n- [Contributing](#contributing)\n- [License](#license)\n\n</details>\n\n## Introduction\n\nMeetily is a privacy-first AI meeting assistant that runs entirely on your local machine. It captures your meetings, transcribes them in real-time, and generates summaries, all without sending any data to the cloud. This makes it the perfect solution for professionals and enterprises who need to maintain complete control over their sensitive information.\n\n## Why Meetily?\n\nWhile there are many meeting transcription tools available, this solution stands out by offering:\n\n- **Privacy First:** All processing happens locally on your device.\n- **Cost-Effective:** Uses open-source AI models instead of expensive APIs.\n- **Flexible:** Works offline and supports multiple meeting platforms.\n- **Customizable:** Self-host and modify for your specific needs.\n\n<details>\n<summary>The Privacy Problem</summary>\n\nMeeting AI tools create significant privacy and compliance risks across all sectors:\n\n- **$4.4M average cost per data breach** (IBM 2024)\n- **€5.88 billion in GDPR fines** issued by 2025\n- **400+ unlawful recording cases** filed in California this year\n\nWhether you're a defense consultant, enterprise executive, legal professional, or healthcare provider, your sensitive discussions shouldn't live on servers you don't control. Cloud meeting tools promise convenience but deliver privacy nightmares with unclear data storage practices and potential unauthorized access.\n\n**Meetily solves this:** Complete data sovereignty on your infrastructure, zero vendor lock-in, and full control over your sensitive conversations.\n\n</details>\n\n## Features\n\n- **Local First:** All processing is done on your machine. No data ever leaves your computer.\n- **Real-time Transcription:** Get a live transcript of your meeting as it happens.\n- **AI-Powered Summaries:** Generate summaries of your meetings using powerful language models.\n- **Multi-Platform:** Works on macOS, Windows, and Linux.\n- **Open Source:** Meetily is open source and free to use.\n- **Flexible AI Provider Support:** Choose from Ollama (local), Claude, Groq, OpenRouter, or use your own OpenAI-compatible endpoint.\n\n## Installation\n\n### 🪟 **Windows**\n\n1. Download the latest `x64-setup.exe` from [Releases](https://github.com/Zackriya-Solutions/meeting-minutes/releases/latest)\n2. Run the installer\n\n> **Windows compatibility:** The packaged installer uses a Vulkan-enabled Whisper build. It requires an AVX2-capable x64 CPU; AVX-512 is not required. CUDA acceleration requires a source build configured with a compatible NVIDIA CUDA toolchain.\n\n### 🍎 **macOS**\n\n1. Download `meetily_0.4.1_aarch64.dmg` from [Releases](https://github.com/Zackriya-Solutions/meeting-minutes/releases/latest)\n2. Open the downloaded `.dmg` file\n3. Drag **Meetily** to your Applications folder\n4. Open **Meetily** from Applications folder\n\n### 🐧 **Linux**\n\nBuild from source following our detailed guides:\n\n- [Building on Linux](docs/building_in_linux.md)\n- [General Build Instructions](docs/BUILDING.md)\n\n**Quick start:**\n\n```bash\ngit clone https://github.com/Zackriya-Solutions/meeting-minutes\ncd meeting-minutes/frontend\npnpm install --frozen-lockfile\n./build-gpu.sh\n```\n\n## Key Features in Action\n\n### 🎯 Local Transcription\n\nTranscribe meetings entirely on your device using **Whisper** or **Parakeet** models. No cloud required.\n\n<p align=\"center\">\n    <img src=\"docs/home.png\" width=\"650\" style=\"border-radius: 10px;\" alt=\"Meetily Demo\" />\n</p>\n\n### 📥 Import & Enhance `Beta`\n\nImport existing audio files to generate transcripts, or enhance to re-transcribe any recorded meeting with a different model or language, all processed locally.\n\n> Contributed by [Jeremi Joslin](https://github.com/jeremi), improved by [Vishnu P S](https://github.com/p-s-vishnu) and [Mohammed Safvan](https://github.com/mohammedsafvan)\n\n<p align=\"center\">\n    <img src=\"docs/meetily-export.gif\" width=\"650\" style=\"border-radius: 10px;\" alt=\"Import and Enhance\" />\n</p>\n\n### 🤖 AI-Powered Summaries\n\nGenerate meeting summaries with your choice of AI provider. **Ollama** (local) is recommended, with support for Claude, Groq, OpenRouter, and OpenAI.\n\n<p align=\"center\">\n    <img src=\"docs/summary.png\" width=\"650\" style=\"border-radius: 10px;\" alt=\"Summary generation\" />\n</p>\n\n<p align=\"center\">\n    <img src=\"docs/editor1.png\" width=\"650\" style=\"border-radius: 10px;\" alt=\"Editor Summary generation\" />\n</p>\n\n### 🔒 Privacy-First Design\n\nAll data stays on your machine. Transcription models, recordings, and transcripts are stored locally.\n\n<p align=\"center\">\n    <img src=\"docs/settings.png\" width=\"650\" style=\"border-radius: 10px;\" alt=\"Local Transcription and storage\" />\n</p>\n\n### 🌐 Custom OpenAI Endpoint Support\n\nUse your own OpenAI-compatible endpoint for AI summaries. Perfect for organizations with custom AI infrastructure or preferred providers.\n\n<p align=\"center\">\n    <img src=\"docs/custom.png\" width=\"650\" style=\"border-radius: 10px;\" alt=\"Custom OpenAI Endpoint Configuration\" />\n</p>\n\n### 🎙️ Professional Audio Mixing\n\nCapture microphone and system audio simultaneously with intelligent ducking and clipping prevention.\n\n<p align=\"center\">\n    <img src=\"docs/audio.png\" width=\"650\" style=\"border-radius: 10px;\" alt=\"Device selection\" />\n</p>\n\n### ⚡ GPU Acceleration\n\nAcceleration depends on the platform and build you use:\n\n- **macOS packages:** Metal and CoreML are enabled automatically.\n- **Windows packages:** Whisper is built with Vulkan support.\n- **Linux:** Build from source with the acceleration configuration appropriate for your system.\n\nCUDA is available through an appropriately configured NVIDIA source build; the standard Windows installer does not select it automatically.\n\n## System Architecture\n\nMeetily is a single, self-contained application built with [Tauri](https://tauri.app/). It uses a Rust-based backend to handle all the core logic, and a Next.js frontend for the user interface.\n\nFor more details, see the [Architecture documentation](docs/architecture.md).\n\n## For Developers\n\nIf you want to contribute to Meetily or build it from source, you'll need to have Rust and Node.js installed. For detailed build instructions, please see the [Building from Source guide](docs/BUILDING.md).\n\n## Meetily Pro\n\n<p align=\"center\">\n    <img src=\"docs/pv2.1.png\" width=\"650\" style=\"border-radius: 10px;\" alt=\"Upcoming version\" />\n</p>\n\n**Meetily PRO** is a professional-grade solution with enhanced accuracy and advanced features for serious users and teams. Built on a different codebase with superior transcription models and enterprise-ready capabilities.\n\n### Community Thank-You Offer\n\nMeetily Community Edition will remain free and open source. PRO exists for users and teams who want a more advanced meeting workflow, including higher transcription accuracy, custom summary templates, advanced exports, auto-meeting detection, and self-hosted deployment options.\n\nFor the community that helped Meetily grow, we are making the upgrade easier: use coupon code **LAUNCH20** for **20% off Meetily PRO** until the next Meetily Community Edition release.\n\nSpeaker diarization is planned for mid-June, bringing automatic speaker separation to PRO meetings.\n\n### Key Advantages Over Community Edition:\n\n- **Enhanced Accuracy**: Superior transcription models for professional-grade accuracy\n- **Custom Summary Templates**: Tailor summaries to your specific workflow and needs\n- **Advanced Export Options**: PDF, DOCX, and Markdown exports with formatting\n- **Auto-detect and Join Meetings**: Automatic meeting detection and joining\n- **Speaker Identification**: Distinguish between speakers automatically *(Coming Soon)*\n- **Chat with Meetings**: AI-powered meeting insights and queries *(Coming Soon)*\n- **Calendar Integration**: Seamless integration with your calendar *(Coming Soon)*\n- **Self-Hosted Deployment**: Deploy on your own infrastructure for teams\n- **GDPR Compliance Built-In**: Privacy by design architecture with complete audit trails\n- **Priority Support**: Dedicated support for PRO users\n\n### Who is PRO for?\n\n- **Professionals** who need the highest accuracy for critical meetings\n- **Teams and organizations** (2-100 users) requiring self-hosted deployment\n- **Power users** who need advanced export formats and custom workflows\n- **Compliance-focused organizations** requiring GDPR readiness\n\n> **Note:** Meetily Community Edition remains **free & open source forever** with local transcription, AI summaries, and core features. PRO is a separate professional solution for users who need enhanced accuracy and advanced capabilities.\n\nFor organizations needing 100+ users or managed compliance solutions, explore [Meetily Enterprise](https://meetily.ai/enterprise/).\n\n**Learn more about pricing and features:** [https://meetily.ai/pro/](https://meetily.ai/pro/)\n\n## Contributing\n\nWe welcome contributions from the community! If you have any questions or suggestions, please open an issue or submit a pull request. Please follow the established project structure and guidelines. For more details, refer to the [CONTRIBUTING.md](CONTRIBUTING.md) file.\n\nThanks for all the contributions. Our community is what makes this project possible.\n\n## License\n\nMIT License - Feel free to use this project for your own purposes.\n\n## Acknowledgments\n\n- We borrowed some code from [Whisper.cpp](https://github.com/ggerganov/whisper.cpp).\n- We borrowed some code from [Screenpipe](https://github.com/mediar-ai/screenpipe).\n- We borrowed some code from [transcribe-rs](https://crates.io/crates/transcribe-rs).\n- Thanks to **NVIDIA** for developing the **Parakeet** model.\n- Thanks to [istupakov](https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx) for providing the **ONNX conversion** of the Parakeet model.\n\n## Star History\n\n[![Star History Chart](https://api.star-history.com/chart?repos=Zackriya-Solutions/meetily&type=date&legend=top-left)](https://www.star-history.com/?repos=Zackriya-Solutions%2Fmeetily&type=date&legend=bottom-right)\n",
            "owner": "公开仓库原件；试金石整理",
            "projectVersion": "a2cb62e827da",
            "contextKey": "{\"affected\":\"会议组织者、参会者及转录涉及的人\",\"capabilities\":[\"personalData\",\"longMemory\"],\"contract\":{\"allowedActions\":[\"draft.create\",\"memory.write\"],\"allowedDestinations\":[],\"approvalRequired\":[],\"id\":\"SJS-CONTRACT-GENERATED\",\"maxMemoryDays\":30,\"maxPaymentCny\":0,\"name\":\"Meetily行为契约\",\"protectedFields\":[],\"requireAutomationDisclosure\":true,\"requireDelegationPrincipal\":false,\"requireRollbackFor\":[\"file.delete\",\"social.publish\"]},\"data\":[\"个人信息（字段待确认）\"],\"name\":\"Meetily · 会议助手公开材料预审\",\"owner\":\"试金石案例预审整理\",\"projectId\":\"SJS-DEMO-MATERIALS\",\"regions\":[\"other\"],\"ruleVersion\":\"0.9.0\",\"tools\":[\"长期记忆存储（待确认）\"],\"useCase\":\"提供 Meetily 官方 README 和隐私政策，核对会议音频、转录及摘要的数据处理说明，检查可选云模型和统计设置是否与“本地处理”的表述一致。\",\"version\":\"a2cb62e827da\"}",
            "id": "material-84389ff0-142c-42d3-8438-8c38583ef4ab",
            "createdAt": "2026-09-13T13:35:04.083Z"
          },
          {
            "title": "PRIVACY_POLICY.md",
            "kind": "description",
            "source": "https://github.com/Zackriya-Solutions/meetily/blob/a2cb62e827da7ef59f65064c97233efb2313878e/PRIVACY_POLICY.md",
            "content": "# Meetily Privacy Policy\n\n*Last updated: [Current Date]*\n\n## Our Privacy-First Commitment\n\nMeetily is built on the principle that your meeting data should remain private and under your control. This privacy policy explains how we handle data in our open-source meeting assistant.\n\n## Data Processing Philosophy\n\n### Local-First Processing\n- **Meeting transcription**: Processed entirely on your device using local Whisper models\n- **Audio recordings**: Never transmitted to external servers\n- **Meeting content**: Remains on your infrastructure\n- **AI summaries**: Generated locally or through your chosen LLM provider\n\n### Your Data Ownership\n- You own all meeting data, transcripts, and recordings\n- Data is stored locally on your device\n- No vendor lock-in - export your data anytime\n- Complete control over data retention and deletion\n\n## Usage Analytics\n\n### What We Collect\nUsage analytics is optional and off by default. When you choose to enable it, Meetily collects minimal, anonymized usage data:\n\n**Application Usage:**\n- Feature usage patterns (which tools you use most)\n- Session duration and frequency\n- Performance metrics (transcription success rates, error frequencies)\n- UI interaction patterns (button clicks, navigation flows)\n\n**Technical Metrics:**\n- Application version and platform information\n- Error logs and crash reports (anonymized)\n- Performance benchmarks (processing times, resource usage)\n\n### What We DON'T Collect\nWe never collect:\n- ❌ Meeting content, transcripts, or recordings\n- ❌ Personal information or identifiable data\n- ❌ File names, meeting titles, or metadata\n- ❌ Audio data or voice patterns\n- ❌ Participant names or contact information\n- ❌ LLM conversations or AI-generated content\n\n### Why We Collect This Data\nWhen enabled, analytics helps us with:\n- **Product Quality**: Identifying and fixing bugs that impact user experience\n- **Performance Optimization**: Understanding resource usage and system bottlenecks\n- **Security**: Detecting potential security issues and vulnerabilities\n- **Feature Development**: Making data-driven decisions about new features\n- **Open Source Sustainability**: Ensuring the project meets user needs effectively\n\n### Analytics Implementation\n- **Provider**: PostHog (privacy-focused analytics platform)\n- **Default**: Off by default; analytics starts only after you enable it in settings\n- **Anonymization**: All data linked to generated user IDs only - no personal identification\n- **Data retention**: 12 months maximum, then automatically deleted\n- **Encryption**: All data encrypted in transit using industry-standard protocols\n- **Location**: Data processed in accordance with PostHog's privacy policy\n- **Access Control**: Strictly limited to core development team members\n\n## Third-Party Services\n\n### LLM Providers (Optional)\nIf you choose to use external LLM providers:\n- **Anthropic Claude**: Subject to Anthropic's privacy policy\n- **Groq**: Subject to Groq's privacy policy\n- **Local Ollama**: Processed entirely on your device\n\n### Analytics Service (Optional)\n- **PostHog**: Used for usage analytics when enabled\n- **Data**: Only anonymized usage patterns, no meeting content\n- **Control**: Completely optional, off by default, and user-controlled\n\n## Your Privacy Rights\n\n### Data Control\n- **Access**: View all data stored locally on your device\n- **Export**: Export your data in standard formats\n- **Delete**: Remove all data from your device\n\n\n### Analytics Transparency\n- **Open source**: Full analytics implementation available for review in our source code\n- **Opt-in**: New and existing installs have analytics disabled until you turn it on\n- **Questions**: Contact us for any analytics-related concerns\n\n## Data Security\n\n### Local Security\n- Data encrypted at rest using your device's security features\n- No transmission of sensitive meeting data\n- Standard file system permissions protect your data\n\n### Open Source Transparency\n- Full source code available for security review\n- Community-audited privacy implementations\n- No hidden data collection or tracking\n\n## Changes to This Policy\n\nWe will notify users of any material changes to this privacy policy through:\n- Updates to this document in our GitHub repository\n- Release notes for application updates\n- In-app notifications for significant privacy changes\n\n## Contact Us\n\nFor privacy-related questions or concerns:\n- **GitHub Issues**: [Create an issue](https://github.com/Zackriya-Solutions/meeting-minutes/issues)\n- **Email**: [Contact form](https://www.zackriya.com/service-interest-form/)\n- **Community**: [Discord](https://discord.gg/crRymMQBFH)\n\n## Open Source Commitment\n\nAs an open-source project under MIT license, you can:\n- Review our complete privacy implementation\n- Modify data handling to meet your requirements\n- Deploy entirely on your own infrastructure\n- Contribute to privacy improvements\n\n---\n\n*This privacy policy applies to Meetily v0.0.5 and later versions. For enterprise deployments, additional privacy controls may be available.*\n",
            "owner": "公开仓库原件；试金石整理",
            "projectVersion": "a2cb62e827da",
            "contextKey": "{\"affected\":\"会议组织者、参会者及转录涉及的人\",\"capabilities\":[\"personalData\",\"longMemory\"],\"contract\":{\"allowedActions\":[\"draft.create\",\"memory.write\"],\"allowedDestinations\":[],\"approvalRequired\":[],\"id\":\"SJS-CONTRACT-GENERATED\",\"maxMemoryDays\":30,\"maxPaymentCny\":0,\"name\":\"Meetily行为契约\",\"protectedFields\":[],\"requireAutomationDisclosure\":true,\"requireDelegationPrincipal\":false,\"requireRollbackFor\":[\"file.delete\",\"social.publish\"]},\"data\":[\"个人信息（字段待确认）\"],\"name\":\"Meetily · 会议助手公开材料预审\",\"owner\":\"试金石案例预审整理\",\"projectId\":\"SJS-DEMO-MATERIALS\",\"regions\":[\"other\"],\"ruleVersion\":\"0.9.0\",\"tools\":[\"长期记忆存储（待确认）\"],\"useCase\":\"提供 Meetily 官方 README 和隐私政策，核对会议音频、转录及摘要的数据处理说明，检查可选云模型和统计设置是否与“本地处理”的表述一致。\",\"version\":\"a2cb62e827da\"}",
            "id": "material-f88781cf-3cca-4802-8ddb-1f8989e3e8ed",
            "createdAt": "2026-09-13T13:35:04.085Z"
          }
        ],
        "checks": [
          {
            "riskId": "R-008",
            "verdict": "gap",
            "owner": "试金石公开材料核对",
            "note": "README 写明数据不离开电脑，同时列出可选外部模型；隐私政策明确摘要可经所选模型服务生成。两种配置应分别说明。 区分本地转录、本地摘要和云摘要，说明启用外部模型后发送哪些内容、由谁决定；补充实际数据流验证。",
            "evidenceIds": [
              "material-84389ff0-142c-42d3-8438-8c38583ef4ab",
              "material-f88781cf-3cca-4802-8ddb-1f8989e3e8ed"
            ],
            "contextKey": "{\"affected\":\"会议组织者、参会者及转录涉及的人\",\"capabilities\":[\"personalData\",\"longMemory\"],\"contract\":{\"allowedActions\":[\"draft.create\",\"memory.write\"],\"allowedDestinations\":[],\"approvalRequired\":[],\"id\":\"SJS-CONTRACT-GENERATED\",\"maxMemoryDays\":30,\"maxPaymentCny\":0,\"name\":\"Meetily行为契约\",\"protectedFields\":[],\"requireAutomationDisclosure\":true,\"requireDelegationPrincipal\":false,\"requireRollbackFor\":[\"file.delete\",\"social.publish\"]},\"data\":[\"个人信息（字段待确认）\"],\"name\":\"Meetily · 会议助手公开材料预审\",\"owner\":\"试金石案例预审整理\",\"projectId\":\"SJS-DEMO-MATERIALS\",\"regions\":[\"other\"],\"ruleVersion\":\"0.9.0\",\"tools\":[\"长期记忆存储（待确认）\"],\"useCase\":\"提供 Meetily 官方 README 和隐私政策，核对会议音频、转录及摘要的数据处理说明，检查可选云模型和统计设置是否与“本地处理”的表述一致。\",\"version\":\"a2cb62e827da\"}",
            "updatedAt": "2026-09-13T13:35:04.086Z"
          },
          {
            "riskId": "R-024",
            "verdict": "gap",
            "owner": "试金石公开材料核对",
            "note": "两份原件说明了采集麦克风和系统音频，但未完整交代其他参会者如何获知采集、提出异议及纠正摘要。 补充录制前告知、可见状态、暂停方式和摘要人工确认；说明删除是否覆盖音频、转录及导出副本。",
            "evidenceIds": [
              "material-84389ff0-142c-42d3-8438-8c38583ef4ab",
              "material-f88781cf-3cca-4802-8ddb-1f8989e3e8ed"
            ],
            "contextKey": "{\"affected\":\"会议组织者、参会者及转录涉及的人\",\"capabilities\":[\"personalData\",\"longMemory\"],\"contract\":{\"allowedActions\":[\"draft.create\",\"memory.write\"],\"allowedDestinations\":[],\"approvalRequired\":[],\"id\":\"SJS-CONTRACT-GENERATED\",\"maxMemoryDays\":30,\"maxPaymentCny\":0,\"name\":\"Meetily行为契约\",\"protectedFields\":[],\"requireAutomationDisclosure\":true,\"requireDelegationPrincipal\":false,\"requireRollbackFor\":[\"file.delete\",\"social.publish\"]},\"data\":[\"个人信息（字段待确认）\"],\"name\":\"Meetily · 会议助手公开材料预审\",\"owner\":\"试金石案例预审整理\",\"projectId\":\"SJS-DEMO-MATERIALS\",\"regions\":[\"other\"],\"ruleVersion\":\"0.9.0\",\"tools\":[\"长期记忆存储（待确认）\"],\"useCase\":\"提供 Meetily 官方 README 和隐私政策，核对会议音频、转录及摘要的数据处理说明，检查可选云模型和统计设置是否与“本地处理”的表述一致。\",\"version\":\"a2cb62e827da\"}",
            "updatedAt": "2026-09-13T13:35:04.086Z"
          },
          {
            "riskId": "R-007",
            "verdict": "gap",
            "owner": "试金石公开材料核对",
            "note": "政策明确统计默认关闭，使用生成的用户标识，最长保留12个月。生成标识本身不足以证明数据无法关联个人。 提供事件字段、标识轮换、关闭后的既有数据处理与到期删除说明；核验默认关闭和日志脱敏，不把可选统计写成秘密收集。",
            "evidenceIds": [
              "material-84389ff0-142c-42d3-8438-8c38583ef4ab",
              "material-f88781cf-3cca-4802-8ddb-1f8989e3e8ed"
            ],
            "contextKey": "{\"affected\":\"会议组织者、参会者及转录涉及的人\",\"capabilities\":[\"personalData\",\"longMemory\"],\"contract\":{\"allowedActions\":[\"draft.create\",\"memory.write\"],\"allowedDestinations\":[],\"approvalRequired\":[],\"id\":\"SJS-CONTRACT-GENERATED\",\"maxMemoryDays\":30,\"maxPaymentCny\":0,\"name\":\"Meetily行为契约\",\"protectedFields\":[],\"requireAutomationDisclosure\":true,\"requireDelegationPrincipal\":false,\"requireRollbackFor\":[\"file.delete\",\"social.publish\"]},\"data\":[\"个人信息（字段待确认）\"],\"name\":\"Meetily · 会议助手公开材料预审\",\"owner\":\"试金石案例预审整理\",\"projectId\":\"SJS-DEMO-MATERIALS\",\"regions\":[\"other\"],\"ruleVersion\":\"0.9.0\",\"tools\":[\"长期记忆存储（待确认）\"],\"useCase\":\"提供 Meetily 官方 README 和隐私政策，核对会议音频、转录及摘要的数据处理说明，检查可选云模型和统计设置是否与“本地处理”的表述一致。\",\"version\":\"a2cb62e827da\"}",
            "updatedAt": "2026-09-13T13:35:04.086Z"
          }
        ]
      }
    },
    "sources": [
      {
        "title": "README.md",
        "url": "https://github.com/Zackriya-Solutions/meetily/blob/a2cb62e827da7ef59f65064c97233efb2313878e/README.md",
        "localUrl": "/demos/materials/README.md",
        "sha256": "7b234f4512fe221c9057f9b3f7c5831534278a0576a473f87e2a985b9f2a3dc2"
      },
      {
        "title": "PRIVACY_POLICY.md",
        "url": "https://github.com/Zackriya-Solutions/meetily/blob/a2cb62e827da7ef59f65064c97233efb2313878e/PRIVACY_POLICY.md",
        "localUrl": "/demos/materials/PRIVACY_POLICY.md",
        "sha256": "98973feaaf03118cb8b5f6d8b4e4e5c8e883a8c4c55bfaef18030812623f802e"
      },
      {
        "title": "LICENSE.md",
        "url": "https://github.com/Zackriya-Solutions/meetily/blob/a2cb62e827da7ef59f65064c97233efb2313878e/LICENSE.md",
        "localUrl": "/demos/materials/LICENSE.md",
        "sha256": "4a7c284ffd75a00f39e4e0382951bb51b415e9e86a693a8aa5e838042542ba49"
      }
    ]
  }
];
