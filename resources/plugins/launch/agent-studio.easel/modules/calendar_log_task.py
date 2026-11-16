"""Original calendar and log skills use the existing owners and shared operations."""
import factory_cli


def instructions(paths):
    return ('## 日历与发布记录共享接线\n不要运行原文独立脚本/后台服务或手改JSON。'
            '现有 outputs/_schedule.json 继续是内容/事件日历owner，现有分析所用发布记录继续是原owner。'
            '原生 easel_calendar 直接提供 operation=schedule.list/get/context/create/update/check/checks/upcoming/seedHolidays/importEvents/recordPublish。'
            'list可用itemKind/platform/status/since/until；context提供days及可选gap（断更阈值天数，默认7）；upcoming提供days及可选itemKind。'
            'create/update沿用原title/date/platform/time/status/note/kind/url/source/event_type/end_date，update要原id并先get完整记录。'
            'seedHolidays提供year，原农历脚本换算，报告真实lunar_skipped，不能伪称来源齐全；查询真实已铺事件。'
            'importEvents提供events数组，每项title/date及可选platform/time/note/event_type/end_date；同名同日原幂等合并。'
            '真实当年假期时长/展会/政策等仍需可靠来源，固定节日日期并不证明官方放假安排；缺失来源标待补。'
            '原生 easel_publish_log 提供operation=publish-log.record/query/stat。record只记已发生发布的明确用户报告或实际可核证回执，'
            '必填platform/title/sourceDescription；可选url/type/published_at/views/likes/comments/shares/skill_source/profile/persona_score/persona_verdict/tags/notes，tags为原逗号分隔文本。'
            '发布记录保留原数字id；历史字符串id可读，不静默重编号。query可用platform/profile/since/until/keyword/latest/limit；'
            'stat可用相同过滤和by=platform/type/month、min_n，返回warning需如实报告；since/until沿用原时间戳墙上日期，until包含结束日全天，不重写历史时间或换时区。'
            '没有已有发布资料就query/stat读空，不调用record；排期、草稿、检查通过、测试产物都不能作为published事实。'
            '本任务不触发公开发布、通知、账号授权或新的调度器。只填写用户已授权的草稿/活动，并用原list/context/get读回；'
            'publish-log.record不自动写日历或粉丝快照；已有成功发布事实需要原回调时，schedule.recordPublish提供platform/title/sourceDescription及可选url/type/tags/note/source/forwardLog。'
            '原回调追加日历后best-effort转发同一发布日志，检查ok/skipped和publicationLog.status，失败只补日志，不重跑日历追加；保留宿主EASEL_CALENDAR_AUTORECORD=0防重复及forwardLog=false。'
            '外部publisher自动调用尚需其真实成功回执接线；本任务不能把回调接口可用写成已经真实发布。'
            '无原生工具时' + factory_cli.FILE_CALL + '。\n'
            'request字段与原生operation契约相同；不得覆盖身份/工作区请求字段或另建存储。')
