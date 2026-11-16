"""Shared original publish-analysis task; no publishing action."""
import factory_cli
INSTRUCTIONS = (
    '\n\nStudio 共享发布归因：easel_publish_analysis 工具，或以 operation=publish-analysis.run '
    + factory_cli.FILE_CALL + '；'
    'mode=time/tags/types/growth/all，原all仅A+B+C，不含growth。'
    'inputPath为工作区原发布记录JSON（entries），省略则只读现有_analytics/publish-log.json及旧publish-log.json；'
    'outputPath是outputs下新JSON，sourceDescription说明真实来源；可按profile筛选。'
    'growth可提供followerPath（snapshots），接受tracking.run export-followers的原格式；缺少则明确跳过，不称增长验收。'
    '带时区时间与纯日期快照混用时必须提供timeZone，例如画像的Asia/Shanghai；先明确时区，不猜。'
    '显式时区用于时段桶本地时间，增长窗口按UTC精确小时；原源时间字符串不改。'
    '保留原coverage和样本warning；缺失指标仅在原proxy分数中不贡献分，不解释成观测零或真实因果归因。'
    '检查实际JSON、artifact哈希和production回执，重新读取；不写发布事件、不抓取、不对外发布或回复。'
)
