"""Common batch task uses the same execution and completed-result owner as the workshop."""
import factory_cli


def instructions(paths):
    return ('## 批量处理共享模块接线\n'
            '原batch_process.py负责平铺目录筛选和命名。当前常用范围：图片resize、视频aspect、音频normalize。'
            '其他原技能操作尚未接线，不宣称全部支持；每批最多50个文件。先preview确认输入，再run。'
            '优先调用easel_batch；没有原生工具时' + factory_cli.FILE_CALL + '。请求：'
            '{"operation":"batch.run","mode":"preview","media":"image","action":"resize",'
            '"inputDirectory":"inputs","parameters":{"width":1080}}。'
            '确认后改mode=run，指定新outputDirectory（例如outputs/批次一）；'
            '视频使用media=video/action=aspect/parameters={"ratio":"9:16","mode":"pad"}；'
            '音频使用media=audio/action=normalize，parameters可省略。'
            '复用已选媒体实现，不另起调度器、不自动重试、不覆盖源文件或已有产物。'
            'preview只读且不保存制作记录；run由production.list/get读取持久化结果。'
            '核对succeeded/failed/failures和真实artifacts；partial或rejected必须如实报告，'
            '不得把目录列表、任务准备或部分成功写成全部完成。不对外发布。')
