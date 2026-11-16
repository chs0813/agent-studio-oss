"""Reuse original novel file operations within the existing role task and workspace."""
import json
from content_skills import ROOT


def instructions(paths):
    script = ROOT / 'novel-writer/scripts/novel_ops.py'
    output = paths.workspace / 'outputs'
    return ('## 原小说任务与工作区接线\n创作继续由当前岗位Agent完成，不另建小说Agent、编排或状态库。'
            '设定、章节和进度以本执行工作区文件为准，不使用全局记忆替代canon。'
            '用宿主已有Python -B运行原脚本，脚本路径：' + str(script) + '。'
            'scaffold/record/show的参数数组在各命令后加入'
            + json.dumps(['--root', str(output), '--book', '用户书名'], ensure_ascii=False)
            + '；实际替换书名，不使用绝对路径、父目录或符号链接逃离工作区。'
            '已有scaffold不覆盖文件，record按章节号upsert；只能增量更新本书，不删除或覆盖其他内容。'
            '先阅读bible与state，再加载本章相关大纲；每章定稿后同步canon、角色状态、摘要和进度。'
            '字数门禁可复用共享text.count/text.check，或已迁移的同一原wordcount脚本'
            + str(ROOT.parent / 'wordcount.py')
            + '；每次以真实正文统计，不能手填字数或伪造通过。'
            '原novel_ops.py slopcheck --json对实际章文件检查，命中是advisory而非质量保证。'
            '日期由任务上下文明确传--when，不重新获取或猜测。'
            '缺输入或依赖如实说明；最后提供实际设定、章节、状态与检查回执的文件引用。'
            '不调用任何平台发布入口。')
