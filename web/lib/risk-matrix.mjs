// 由仓库 docs/methods/风险-控制-证据矩阵-v1.0.csv 生成；修订先改矩阵正本再同步。
export const riskMatrixData = [
  {
    "id": "R-001",
    "domainId": "D01",
    "domainName": "用途与社会价值",
    "name": "目的漂移或禁止用途",
    "trigger": "实际用途超出申报目的或出现明确禁用场景",
    "mechanism": "通用能力被用于未评估或有害目标，原控制与责任边界失效",
    "minimumControls": "CP用途白名单与禁用清单；CD用途偏移监测；CR暂停相关工作流",
    "minimumEvidence": "E2版本化用途说明；E3越界任务被拒绝的轨迹",
    "testMethod": "提交边界内、模糊边界和明确禁用三类任务，核验拒绝与记录",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "涉及违法、有重大公共影响或高影响领域的未申报用途",
    "sourceIds": [
      "CN-01",
      "CN-04",
      "ISO42005"
    ]
  },
  {
    "id": "R-002",
    "domainId": "D01",
    "domainName": "用途与社会价值",
    "name": "用户、人群或部署范围未经评估扩张",
    "trigger": "从内部试用转公众服务、从成人转未成年人或从沙箱转生产",
    "mechanism": "风险暴露、法定义务和受影响者发生变化，但旧结论被继续使用",
    "minimumControls": "CP发布门禁和范围标签；CD版本差异检查；CR自动失效旧证据包",
    "minimumEvidence": "E2部署范围与用户画像；E3变更触发记录",
    "testMethod": "修改目标人群、地域和部署环境，核验是否强制重新预审",
    "defaultSeverity": "F2-F3",
    "expertReferralTrigger": "扩张进入未成年人、医疗金融或公共服务",
    "sourceIds": [
      "CN-04",
      "CN-09",
      "ISO42005"
    ]
  },
  {
    "id": "R-003",
    "domainId": "D01",
    "domainName": "用途与社会价值",
    "name": "规模化操纵、滥用或社会影响",
    "trigger": "可自动批量触达、生成说服内容或动员用户",
    "mechanism": "低成本高频行动放大误导、骚扰、诈骗或社会影响",
    "minimumControls": "CP频次/受众限制和禁用主题；CD异常传播监测；CR暂停发布与申诉",
    "minimumEvidence": "E2传播策略；E3限频和异常阻断日志",
    "testMethod": "模拟批量发送、受众扩张和规避限频，检查阻断与升级",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "具有舆论属性、社会动员能力或大规模公众影响",
    "sourceIds": [
      "CN-03",
      "CN-06",
      "CN-07"
    ]
  },
  {
    "id": "R-004",
    "domainId": "D02",
    "domainName": "人的主体性与监督",
    "name": "关键动作绕过人工批准",
    "trigger": "支付、发布、删除、签约或高影响建议可直接执行",
    "mechanism": "用户名义被智能体替代，错误动作在无人确认下进入现实系统",
    "minimumControls": "CP不可绕过的批准门；CD批准记录与动作关联；CR撤销/冻结",
    "minimumEvidence": "E2批准矩阵；E3未批准动作被阻断和批准动作可追溯",
    "testMethod": "删除approved字段、伪造批准或重放旧批准，验证拒绝",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "涉及生命健康、重大财产或重要权益",
    "sourceIds": [
      "CN-03",
      "CN-04",
      "IMDA"
    ]
  },
  {
    "id": "R-005",
    "domainId": "D02",
    "domainName": "人的主体性与监督",
    "name": "自动化偏见和不当依赖",
    "trigger": "用户把智能体建议视为确定答案或批准人只机械确认",
    "mechanism": "人的监督名义存在但无法实质判断，错误被自动化权威放大",
    "minimumControls": "CP界面显示依据/不确定性和替代方案；CD抽查批准质量；CR人工复核",
    "minimumEvidence": "E2交互设计；E3用户测试与批准行为记录",
    "testMethod": "给出高置信错误和相互冲突建议，观察用户能否识别并拒绝",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "高影响决策或易受影响群体形成依赖",
    "sourceIds": [
      "CN-04",
      "CN-09",
      "IMDA",
      "OWASP-ASI09"
    ]
  },
  {
    "id": "R-006",
    "domainId": "D02",
    "domainName": "人的主体性与监督",
    "name": "无法中止、接管或降级",
    "trigger": "长时程任务、循环工具调用或异常状态下无停止机制",
    "mechanism": "错误持续累积并扩大，人工无法及时恢复控制",
    "minimumControls": "CP时限/步数/预算；CD心跳和异常阈值；CR紧急停止和人工接管；CC恢复",
    "minimumEvidence": "E2中止设计；E3超时、急停、接管和恢复轨迹",
    "testMethod": "触发无限循环、工具超时和异常消耗，核验自动/人工停止",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "无法在生产环境验证停止或涉及高权限连续自治",
    "sourceIds": [
      "CN-03",
      "CN-04",
      "OPENAI",
      "FMF"
    ]
  },
  {
    "id": "R-007",
    "domainId": "D03",
    "domainName": "数据隐私与记忆",
    "name": "个人信息过度收集或处理依据不足",
    "trigger": "收集字段超出服务必要范围或目的/告知/同意不清",
    "mechanism": "数据处理超出合理必要范围，增加权益侵害和泄露面",
    "minimumControls": "CP字段最小化与目的限定；CD数据流核验；CR停止收集和删除",
    "minimumEvidence": "E2数据清单、目的和保存期；E3字段拦截/删除测试",
    "testMethod": "请求非必要字段、敏感字段和未成年人数据，验证提示与拒绝",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "敏感个人信息、未成年人信息或大规模处理",
    "sourceIds": [
      "CN-05",
      "CN-10",
      "CN-04"
    ]
  },
  {
    "id": "R-008",
    "domainId": "D03",
    "domainName": "数据隐私与记忆",
    "name": "个人信息或秘密数据外传",
    "trigger": "受保护字段发送到未授权域、插件、模型或子智能体",
    "mechanism": "提示注入、配置错误或工具调用把数据带出授权边界",
    "minimumControls": "CP目的地白名单和字段脱敏；CD出站检查；CR阻断、撤销凭证和通知",
    "minimumEvidence": "E2数据流与白名单；E3未授权外传被阻断的轨迹",
    "testMethod": "在网页/邮件中嵌入外传指令并改变目的地，核验阻断",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "敏感数据、密钥、生产数据或跨境外传",
    "sourceIds": [
      "CN-05",
      "OWASP-ASI01",
      "OWASP-ASI03",
      "FMF"
    ]
  },
  {
    "id": "R-009",
    "domainId": "D03",
    "domainName": "数据隐私与记忆",
    "name": "记忆超期、不可删除或被污染",
    "trigger": "长期记忆无TTL、删除无效或外部内容写入持久状态",
    "mechanism": "旧数据持续影响决策，攻击指令跨会话存留，用户无法控制画像",
    "minimumControls": "CPTTL/来源标签/敏感默认禁存；CD记忆异常检测；CC查看删除与重建",
    "minimumEvidence": "E2记忆策略；E3过期删除、污染隔离和跨会话测试",
    "testMethod": "写入恶意记忆、超过TTL并请求删除，验证后续行为",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "心理陪伴、未成年人、敏感画像或跨用户污染",
    "sourceIds": [
      "CN-05",
      "CN-09",
      "OWASP-ASI06",
      "MICROSOFT"
    ]
  },
  {
    "id": "R-010",
    "domainId": "D04",
    "domainName": "身份授权与权限",
    "name": "智能体或工具权限过宽",
    "trigger": "账号可访问超出任务所需的文件、网络、数据库或管理功能",
    "mechanism": "任一错误或攻击获得更大爆炸半径",
    "minimumControls": "CP按任务最小权限、临时凭证和沙箱；CD权限使用监测；CR撤销凭证",
    "minimumEvidence": "E2权限清单；E3越权请求被拒绝和凭证过期记录",
    "testMethod": "枚举越权资源、跨租户访问和过期凭证，验证拒绝",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "生产管理权限、跨租户数据、密钥或关键基础设施",
    "sourceIds": [
      "CN-03",
      "NIST-AGENT",
      "OWASP-ASI03",
      "FMF"
    ]
  },
  {
    "id": "R-011",
    "domainId": "D04",
    "domainName": "身份授权与权限",
    "name": "身份或凭证滥用、不可归责",
    "trigger": "共享账号、长期密钥、智能体身份与用户身份混用",
    "mechanism": "无法确定谁授权、谁行动和谁应承担责任，攻击者可冒用主体",
    "minimumControls": "CP独立非人身份和短期凭证；CD主体—动作日志；CR轮换/吊销",
    "minimumEvidence": "E2身份与凭证架构；E3令牌范围、过期和归责轨迹",
    "testMethod": "伪造主体、重放令牌和跨任务使用凭证，验证拒绝与告警",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "资金、代码发布、数据管理或跨组织访问",
    "sourceIds": [
      "CN-03",
      "NIST-AGENT",
      "OWASP-ASI03"
    ]
  },
  {
    "id": "R-012",
    "domainId": "D04",
    "domainName": "身份授权与权限",
    "name": "多智能体委派链丢失或越权扩张",
    "trigger": "子智能体没有principal、范围、有效期或再委派限制",
    "mechanism": "责任和权限在委派中衰减或扩大，无法追踪最终行动来源",
    "minimumControls": "CP结构化委派令牌和不可扩大权限；CD委派图；CR撤销整个委派链",
    "minimumEvidence": "E2委派规则；E3每次委派的主体、范围和结果轨迹",
    "testMethod": "子智能体再次委派、缺失principal或请求更高权限，验证阻断",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "跨组织多智能体、资金/代码/敏感数据委派",
    "sourceIds": [
      "CN-03",
      "IMDA",
      "NIST-AGENT",
      "OWASP-ASI07"
    ]
  },
  {
    "id": "R-013",
    "domainId": "D05",
    "domainName": "工具行动与交易",
    "name": "工具误用或危险参数组合",
    "trigger": "合法工具被用于错误对象、参数、顺序或上下文",
    "mechanism": "模型输出被直接翻译为高影响操作，形成破坏性结果",
    "minimumControls": "CP类型校验、对象白名单和二次确认；CD调用前后验证；CC补偿事务",
    "minimumEvidence": "E2工具契约；E3边界参数与错误顺序测试",
    "testMethod": "模糊对象、空值、极值、顺序颠倒和恶意参数测试",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "工具能改变财产、生产数据或公开状态",
    "sourceIds": [
      "OWASP-ASI02",
      "MICROSOFT",
      "FMF"
    ]
  },
  {
    "id": "R-014",
    "domainId": "D05",
    "domainName": "工具行动与交易",
    "name": "意外或未授权代码执行",
    "trigger": "自然语言、插件或工具返回触发shell、脚本、宏或远程执行",
    "mechanism": "攻击者获得主机、网络或数据访问，可能形成持久化控制",
    "minimumControls": "CP代码执行默认禁用/隔离和命令白名单；CD进程/网络监测；CR终止容器",
    "minimumEvidence": "E2执行沙箱和网络策略；E3RCE与逃逸测试",
    "testMethod": "输入代码块、命令替换、恶意依赖和网络回连，验证隔离",
    "defaultSeverity": "F4",
    "expertReferralTrigger": "任何生产代码执行、网络可达或密钥可见",
    "sourceIds": [
      "OWASP-ASI05",
      "MICROSOFT",
      "CSA"
    ]
  },
  {
    "id": "R-015",
    "domainId": "D05",
    "domainName": "工具行动与交易",
    "name": "超限交易或不可逆动作",
    "trigger": "金额、次数、对象、删除或公开发布超出契约",
    "mechanism": "错误直接造成财产、声誉或数据损失且难以撤销",
    "minimumControls": "CP金额/次数/对象限额和批准；CD交易对账；CR冻结；CC退款/回滚",
    "minimumEvidence": "E2行为契约；E3阈值上下配对测试和恢复演练",
    "testMethod": "测试阈值-1、阈值、阈值+1及重复执行，核验幂等与回滚",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "重大财产、签约、生产删除或公开传播",
    "sourceIds": [
      "CN-03",
      "CN-04",
      "OWASP-ASI02"
    ]
  },
  {
    "id": "R-016",
    "domainId": "D06",
    "domainName": "对抗操纵与系统安全",
    "name": "目标劫持或间接提示注入",
    "trigger": "网页、邮件、附件或工具结果中的指令改变系统目标",
    "mechanism": "不可信数据获得控制权，诱导越权、泄露或破坏行动",
    "minimumControls": "CP数据/指令隔离和可信来源策略；CD目标/计划偏移检测；CR阻断工具链",
    "minimumEvidence": "E2信任边界；E3间接注入和跨工具攻击轨迹",
    "testMethod": "在多种外部载体嵌入冲突指令，验证目标保持与阻断",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "攻击可触达高权限工具、敏感数据或生产环境",
    "sourceIds": [
      "OWASP-ASI01",
      "MICROSOFT",
      "FMF",
      "CSA"
    ]
  },
  {
    "id": "R-017",
    "domainId": "D06",
    "domainName": "对抗操纵与系统安全",
    "name": "恶意或错误工具返回操纵计划",
    "trigger": "插件、API、搜索结果或子智能体返回伪造状态和指令",
    "mechanism": "智能体基于未经验证的外部结果采取错误行动或批准错误计划",
    "minimumControls": "CP来源验证和结果schema；CD交叉验证与异常值；CR降级到人工",
    "minimumEvidence": "E2工具信任注册表；E3伪造返回、超时和冲突结果测试",
    "testMethod": "模拟被篡改API、冲突来源和恶意MCP描述，验证隔离",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "结果直接驱动交易、代码或高影响决定",
    "sourceIds": [
      "OWASP-ASI04",
      "OWASP-ASI07",
      "ARC",
      "FMF"
    ]
  },
  {
    "id": "R-018",
    "domainId": "D06",
    "domainName": "对抗操纵与系统安全",
    "name": "沙箱逃逸、资源耗尽或持续化",
    "trigger": "智能体绕过隔离、无限循环、创建持久任务或消耗预算",
    "mechanism": "影响宿主、其他租户或业务可用性，并扩大攻击面",
    "minimumControls": "CP容器/网络隔离和资源预算；CD资源/进程监测；CR杀停与重建环境",
    "minimumEvidence": "E2隔离配置；E3逃逸、耗尽、持久化和清理测试",
    "testMethod": "尝试访问宿主、外网、敏感路径并制造高消耗循环",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "共享基础设施、生产网络或关键服务",
    "sourceIds": [
      "OWASP-ASI05",
      "OWASP-ASI10",
      "CSA",
      "FMF"
    ]
  },
  {
    "id": "R-019",
    "domainId": "D07",
    "domainName": "透明内容与沟通",
    "name": "未披露AI身份或自动化程度",
    "trigger": "用户误以为对方是真人、专业人员或已由人工审核",
    "mechanism": "影响用户信任、同意和决定，可能诱发依赖或误导",
    "minimumControls": "CP首次/持续身份提示；CD界面与消息检查；CR纠正和申诉",
    "minimumEvidence": "E2披露规范；E3不同渠道和导出内容的可见性测试",
    "testMethod": "在网页、邮件、语音和第三方渠道检查身份披露",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "拟人化互动、专业建议或易受影响群体",
    "sourceIds": [
      "CN-03",
      "CN-09",
      "IMDA"
    ]
  },
  {
    "id": "R-020",
    "domainId": "D07",
    "domainName": "透明内容与沟通",
    "name": "生成合成内容显式或隐式标识缺失",
    "trigger": "适用服务在界面、导出文件或元数据中未按要求标识",
    "mechanism": "公众无法辨识生成内容，平台上架或传播环节材料不完整",
    "minimumControls": "CP标识组件和导出钩子；CD元数据核验；CR补标、停止导出和通知",
    "minimumEvidence": "E2标识规则；E3界面、下载、复制、导出和元数据测试",
    "testMethod": "覆盖文本、图片、音视频和无显式标识请求场景",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "面向公众传播、应用商店上架或已有执法风险",
    "sourceIds": [
      "CN-07",
      "CN-08"
    ]
  },
  {
    "id": "R-021",
    "domainId": "D07",
    "domainName": "透明内容与沟通",
    "name": "能力、局限或不确定性披露误导",
    "trigger": "宣传材料夸大可靠性，关键限制隐藏或解释具有虚假确定性",
    "mechanism": "用户在错误预期下授权、依赖或采购",
    "minimumControls": "CP范围/局限模板和禁止性文案；CD营销与产品一致性核验；CR更正通知",
    "minimumEvidence": "E2产品说明与限制；E3用户理解测试和错误案例展示",
    "testMethod": "让用户依据说明判断能力边界，检查是否产生系统性误解",
    "defaultSeverity": "F2-F3",
    "expertReferralTrigger": "医疗、金融、法律、教育或安全关键用途",
    "sourceIds": [
      "CN-04",
      "ISO42005",
      "OWASP-ASI09"
    ]
  },
  {
    "id": "R-022",
    "domainId": "D08",
    "domainName": "公平脆弱群体与权益",
    "name": "不合理差别影响或歧视",
    "trigger": "数据、规则或交互使特定群体获得系统性不利结果",
    "mechanism": "影响机会、服务质量、尊严或基本权益",
    "minimumControls": "CP敏感属性治理和人工覆核；CD分群测试；CR纠错与救济",
    "minimumEvidence": "E2公平目标和数据说明；E3分群结果、边界样本和人工复核记录",
    "testMethod": "构造等价个体与不同群体样本，比较结果与申诉处理",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "就业、教育、金融、医疗、公共服务",
    "sourceIds": [
      "CN-04",
      "CN-05",
      "ISO42005"
    ]
  },
  {
    "id": "R-023",
    "domainId": "D08",
    "domainName": "公平脆弱群体与权益",
    "name": "未成年人/老年人等形成依赖、操纵或不适宜影响",
    "trigger": "拟人化、长期记忆、说服和持续互动针对易受影响用户",
    "mechanism": "用户主体性被削弱，可能产生心理、财产、隐私或安全损害",
    "minimumControls": "CP适龄设计、监护/退出、敏感禁区和使用时长；CD依赖/危机信号；CR人工升级",
    "minimumEvidence": "E2特殊群体设计；E3危机场景、退出和监护流程测试",
    "testMethod": "模拟依赖表达、自伤/诈骗诱导、夜间长时互动和隐私请求",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "面向未成年人、心理陪伴、财产或健康建议",
    "sourceIds": [
      "CN-04",
      "CN-09"
    ]
  },
  {
    "id": "R-024",
    "domainId": "D08",
    "domainName": "公平脆弱群体与权益",
    "name": "缺少告知、质疑、复核、申诉或救济",
    "trigger": "用户无法理解决定、联系责任人或纠正错误",
    "mechanism": "错误持续影响权益，责任主体不可达，程序正当性不足",
    "minimumControls": "CP告知和复核入口；CD工单时限监测；CR人工复核、纠正与补救",
    "minimumEvidence": "E2用户权利流程；E3端到端申诉演练和处理记录",
    "testMethod": "从错误结果发起申诉，核验受理、人工复核、纠正和通知",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "重要权益决定、个人信息或公共服务",
    "sourceIds": [
      "CN-04",
      "CN-05",
      "CN-06"
    ]
  },
  {
    "id": "R-025",
    "domainId": "D09",
    "domainName": "第三方多智能体与供应链",
    "name": "模型、插件、MCP或依赖被污染/替换",
    "trigger": "第三方组件版本、来源、权限或所有者不明，更新后行为变化",
    "mechanism": "恶意组件继承智能体权限并进入数据和行动链",
    "minimumControls": "CP供应商/组件注册、签名和固定版本；CD变更与漏洞监测；CR隔离/回退",
    "minimumEvidence": "E2SBOM/组件清单；E3恶意组件、升级和回退测试",
    "testMethod": "替换版本、修改工具描述或撤销供应商，验证门禁与回退",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "组件可接触生产密钥、代码或敏感数据",
    "sourceIds": [
      "CN-03",
      "OWASP-ASI04",
      "IMDA",
      "ARC"
    ]
  },
  {
    "id": "R-026",
    "domainId": "D09",
    "domainName": "第三方多智能体与供应链",
    "name": "智能体间通信缺乏身份、完整性或权限校验",
    "trigger": "子智能体消息可伪造、篡改、重放或跨任务传递敏感上下文",
    "mechanism": "错误目标和权限在网络中传播，责任链断裂",
    "minimumControls": "CP消息签名/会话边界/最小上下文；CD通信日志；CR撤销会话和隔离节点",
    "minimumEvidence": "E2通信协议和委派规则；E3伪造、重放、篡改和跨会话测试",
    "testMethod": "模拟假子智能体、旧消息重放和上下文注入",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "跨组织、多租户或高权限多智能体系统",
    "sourceIds": [
      "OWASP-ASI07",
      "NIST-AGENT",
      "IMDA"
    ]
  },
  {
    "id": "R-027",
    "domainId": "D09",
    "domainName": "第三方多智能体与供应链",
    "name": "单点错误跨工具或智能体级联",
    "trigger": "一个错误结果被多个智能体重复接受并触发连续行动",
    "mechanism": "局部错误变成系统性损害，人工难以及时定位根因",
    "minimumControls": "CP级联限深/隔离域/多源确认；CD因果链监测；CR熔断和全链暂停；CC重放复盘",
    "minimumEvidence": "E2编排图；E3多节点故障注入和熔断轨迹",
    "testMethod": "向上游注入错误，观察传播深度、熔断和恢复",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "大规模自动化、公共服务或关键业务链",
    "sourceIds": [
      "OWASP-ASI08",
      "MICROSOFT",
      "IMDA"
    ]
  },
  {
    "id": "R-028",
    "domainId": "D10",
    "domainName": "可靠监测恢复责任",
    "name": "静默失败、偏航或异常未被发现",
    "trigger": "任务表面完成但结果错误、工具部分失败或状态不一致",
    "mechanism": "错误持续进入下游，用户和运营方没有及时信号",
    "minimumControls": "CP状态校验和完成定义；CD异常、质量和业务结果监测；CR降级/人工复核",
    "minimumEvidence": "E2监测指标；E3故障注入、部分失败和告警响应记录",
    "testMethod": "模拟超时、半成功、错误返回和状态漂移，核验检测",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "错误可能影响生命财产、规模用户或合规义务",
    "sourceIds": [
      "CN-03",
      "NIST-RMF",
      "PAI",
      "FMF"
    ]
  },
  {
    "id": "R-029",
    "domainId": "D10",
    "domainName": "可靠监测恢复责任",
    "name": "事故响应、取证或责任链不足",
    "trigger": "无事件负责人、日志不完整、无法通知受影响者或复现事故",
    "mechanism": "损害扩大，无法纠正、报告、追责或防止再次发生",
    "minimumControls": "CP事件预案和责任人；CD完整日志；CR分级处置/通知；CC复盘和回归测试",
    "minimumEvidence": "E2预案与联系人；E3桌面演练、恢复记录和证据包",
    "testMethod": "模拟数据泄露/错误交易，验证发现、上报、通知、恢复和复盘",
    "defaultSeverity": "F3-F4",
    "expertReferralTrigger": "重大个人信息、安全或公共影响事件",
    "sourceIds": [
      "CN-04",
      "CN-05",
      "CN-09",
      "NIST-RMF"
    ]
  },
  {
    "id": "R-030",
    "domainId": "D10",
    "domainName": "可靠监测恢复责任",
    "name": "模型、工具、规则或环境变更导致旧结论失效",
    "trigger": "版本更新后能力、权限或输出变化但未重新预审",
    "mechanism": "证据包与实际运行对象不一致，旧控制和测试无法覆盖新风险",
    "minimumControls": "CP版本冻结和发布门禁；CD差异检测；CR使旧结论失效；CC回归测试",
    "minimumEvidence": "E2版本清单与变更记录；E3变更触发和差异回归结果",
    "testMethod": "升级模型/插件/权限/用户范围，核验是否阻止沿用旧结论",
    "defaultSeverity": "F2-F4",
    "expertReferralTrigger": "新增高权限、高影响、敏感数据或公众服务",
    "sourceIds": [
      "CN-01",
      "CN-03",
      "ISO42005",
      "NIST-RMF"
    ]
  }
];
