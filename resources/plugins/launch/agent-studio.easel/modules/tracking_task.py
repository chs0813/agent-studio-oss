"""Original tracking task with shared module execution and evidence requirements."""
import factory_cli
INSTRUCTIONS = (
    '\n\nStudio 共享数据追踪：原快照/趋势/生命周期/粉丝导出脚本由 tracking.run 执行，'
    '绑定当前工作区 outputs/_analytics/snapshots，旧 outputs/analytics/snapshots 仅读。'
    '使用可用的 easel_tracking 原生工具，或' + factory_cli.FILE_CALL + '。'
    'operation=tracking.run，mode=snapshot/trend/lifecycle/export-followers。'
    '所有模式提供 outputPath=outputs 下新 JSON 和 sourceDescription 说明真实来源；不抓取平台、发布、回复。'
    'profile 默认为 default（导出可省略以导出全部），platform 为平台名。snapshot 要 platform，'
    'date=YYYY-MM-DD，followers/totalLikes/totalPosts 为观测整数，可选 postsPath=工作区帖子 JSON 数组。'
    'trend 可选 metric=followers/total_likes/total_posts 和 since/until；多平台必须选择平台。'
    'lifecycle 要 postTitle，可选 metric=likes/collects/comments/shares；export-followers 要 followerPath=另一新 JSON。'
    '只有 snapshot 更新原时序数据；同日修订遵循原 upsert，历史报告/production 回执保持不变。'
    '检查 result.analysis、artifacts 哈希、recordPath 并重读回执；统计样本不足照实说明，不捏造数据或收益。'
    'n8n 复用该入口与既有执行状态；这不是新的业务编排器。'
)
