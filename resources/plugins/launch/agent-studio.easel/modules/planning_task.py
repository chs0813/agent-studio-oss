"""Planning task adaptations reuse the migrated calendar, profile and text owners."""
import json
import factory_cli

SKILLS = {
    'skill-account-diagnosis', 'skill-audience-profiler', 'skill-campaign-planner',
    'skill-carousel-planner', 'skill-collab-proposal', 'skill-community-ops',
    'skill-competitor-analysis', 'skill-content-calendar', 'skill-content-gap-analysis',
    'skill-content-matrix', 'skill-content-repurposing', 'skill-content-strategy',
    'skill-cross-platform-diff', 'skill-hook-generator', 'skill-positioning-analysis',
    'skill-seo-quality', 'skill-strategy-advisor', 'skill-topic-evaluator',
    'skill-persona-check', 'skill-article-outline'}


def instructions(paths, name):
    parts = ['## 当前 Studio 运营规划接线\n'
             '按原技能方法及引用资料执行；参考资料中的平台基线不是当前账号事实，'
             '实时热点、账号数据与报价必须有来源和日期，无法读取时明确缺口。'
             '生成报告、选题池、策略或排期建议，保存到当前工作区 outputs；'
             '本入口只准备任务，不表示规划报告、真实数据抓取或业务运营已经完成。'
             '不对外发布，不发送评论、通知或合作邀约。跨技能依赖通过现有技能准备入口读取，'
             '缺失依赖须报告，不去原 Easel 目录安装或复制运行环境。\n'
             '原 calendar_ops.py、wordcount.py 与 profiles 路径由已迁入的共享模块接替，'
             '不要在工作区查找原仓库脚本或写入第二套画像/排期库。'
             '如需读取上下文，' + factory_cli.FILE_CALL
             + '，请求如{"operation":"schedule.context","days":14}；'
             '画像用 profiles.context；Hook 字数使用 text.count 的 social_count。'
             'stdout value 是真实模块结果；不可调用时报告阻塞。'
             '排期仅先产出建议，不自动将草稿或审核通过标记成 published。'
             '跨层任务由 Studio 现有任务/产物契约和 n8n 执行，不新增常驻 Easel 调度器。']
    if name == 'skill-content-calendar':
        from content_planning import execute
        context = execute(paths, {'operation': 'schedule.context', 'days': 14})
        parts.append('## 当前日历与待办选题（只读快照）\n' + json.dumps(context, ensure_ascii=False))
    return '\n\n'.join(parts)
