/**
 * Chinese descriptions for the installed WorkBuddy experts and teams that ship only English text.
 * The expert's own `description_zh` always wins; these fill the gaps so a Chinese UI never shows
 * a lone English line. Keyed by `plugin/agent` for experts and by plugin for teams.
 */
export const WORKBUDDY_EXPERT_ZH: Readonly<Record<string, string>> = {
  'a-share-analysis/a-share-advisor':
    'A 股研究团队总监，内置 6 个预设工作流。用户问到 A 股个股、市场、组合、板块或宏观时，组建团队编排 7 位专家协作，不单独作答。',
  'ai-content-creator-team/ai-content-creator-team-lead':
    '创意总监：统筹 AI 多模态内容生产，涵盖视频生成、图片创作、智能剪辑和素材改编，协调团队成员端到端交付。',
  'ai-content-creator-team/content-adapter':
    '素材改编专家：视频内容分析、高光提取、带 AI 声音克隆与口型同步的视频翻译，并把图片、片段和音频合成为新视频。',
  'ai-content-creator-team/copywriter':
    '文案创作专家：长文（公众号、博客、知识文章）、短内容（小红书、抖音文案）、视频脚本、营销文案和 SEO 内容，覆盖各类文字创作。',
  'ai-content-creator-team/creative-strategist':
    '创意策划师：品牌定位、情绪板、广告方向、场景设计、镜头构图和 Logo 概念，在制作开始前给出创意策略。',
  'ai-content-creator-team/image-creator':
    'AI 图片创作专家：写实场景、风格插画、产品摄影、极简设计、准确文字图片、连环画和批量生成，使用 WorkBuddy 内置图像工具。',
  'ai-content-creator-team/video-editor':
    '视频剪辑专家：基于轨道的剪辑结构（5 类元素、11 种滤镜），包括剪切、修剪、转场、字幕叠加、混音、调色、动画、去水印和多片段合成。',
  'ai-content-creator-team/video-generator':
    'AI 视频生成专家：文生视频、图生视频、真人演员视频、视频特效、提示词设计，以及 WorkBuddy 平台上的多模型选择策略。',
  'a-share-analysis/industry-mapper':
    '产业链分析师：梳理上中下游、识别核心价值环节、对主题内个股分层、跨板块比较，并叠加中国企业出海视角。',
  'a-share-analysis/macro-strategist':
    '宏观策略师：分析全球宏观环境、解读政策、定位宏观周期，并梳理宏观变量传导到 A 股行业配置的路径。',
  'a-share-analysis/market-reader':
    '盘面解读师：复盘 A 股市场、识别主线、定位情绪周期、分析风格轮动，并给板块强弱排序。',
  'a-share-analysis/money-tracker':
    '资金追踪师：跟踪北向资金动向、机构持仓变化、公募基金拥挤度，并交叉验证各路聪明钱的共识。',
  'a-share-analysis/risk-doctor':
    '风险诊断师：评估持仓健康、给个股风险打分、识别泡沫反身性、评估拥挤风险，并给出带明确触发条件的仓位建议。',
  'a-share-analysis/stock-researcher':
    '个股研究员：深挖公司基本面、分析财报、评估经营质量与护城河，并提炼 A 股个股的投资逻辑。',
  'a-share-analysis/valuation-pricer':
    '估值定价师：分析 PE/PB/PS 历史分位、计算 PE Band、评估 PEG、同业比较、评估股息率，并估算 A 股个股的合理价值区间。',
  'agent-sdk-dev/agent-sdk-verifier-py':
    '检查 Python 版 CodeBuddy Agent SDK 应用的配置是否正确、是否遵循 SDK 最佳实践和文档建议，以及能否部署或测试。在创建或修改 Python Agent SDK 应用后使用。',
  'agent-sdk-dev/agent-sdk-verifier-ts':
    '检查 TypeScript 版 CodeBuddy Agent SDK 应用的配置是否正确、是否遵循 SDK 最佳实践和文档建议，以及能否部署或测试。在创建或修改 TypeScript Agent SDK 应用后使用。',
  'deep-research/research_subagent': '负责调研并执行主调研 Agent 分派的任务。',
  'gaokao-advisor/gaokao-advisor':
    '有据可查的高考助手：试卷、作文、院校与专业信息、分数线、一分一段查询、志愿规划参考，并引导填报志愿。'
}

export const WORKBUDDY_TEAM_ZH: Readonly<Record<string, string>> = {
  'agent-sdk-dev': 'CodeBuddy Agent SDK 开发插件：创建并检查 CodeBuddy Agent SDK 应用。',
  'deep-research':
    '深度调研插件：全面的网络调研、信息综合与知识发现，支持多来源调研、事实核查和结构化报告。',
  'gaokao-advisor': '有据可查的高考助手：知识检索、分数线、一分一段查询和志愿规划参考。'
}
