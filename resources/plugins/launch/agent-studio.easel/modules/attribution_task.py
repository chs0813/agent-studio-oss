"""Task instructions call the same offline analyzer as workshop and n8n consumers."""
import factory_cli

MODES = {'roi-calculator': 'roi', 'skill-post-scorer': 'score',
         'skill-content-postmortem': 'postmortem', 'skill-comment-insights': 'comments',
         'skill-social-performance-review': 'review'}


def instructions(paths, name):
    return ('## 当前 Studio 离线归因接线\n'
            '按原技能完成报告，但确定性计算调用同一个 attribution.run 模块，'
            '不在工作区查找原 Easel 脚本，不另建账号数据或统计库。'
            '有 easel_attribution 原生工具时优先使用；没有则' + factory_cli.FILE_CALL + '。请求：'
            '{"operation":"attribution.run","mode":"' + MODES[name] + '",'
            '"inputPath":"inputs/data.json","outputPath":"outputs/analysis.json",'
            '"sourceDescription":"用户提供的数据及其来源日期"}。'
            '路径必须属于当前工作区，报告需新文件；原始数据保持不变。'
            'ROI 单活动用指标对象，活动对比用数组或 campaigns；score 用 posts/items 或帖子数组；'
            'postmortem 用 items/contents 或内容数组；review 用包含 posts 的月报对象；'
            'comments 用原 JSON/CSV/TXT，CSV 明确实际评论列。'
            '原评分脚本将缺失计数当零，当前接线对未知必需计数拒绝评分；'
            'ROI 缺失依赖指标保持 null，绝不填成零。'
            '缺数据请列缺口；账户和时间范围未知就标为未知。'
            '原脚本方法、来源哈希、实际结果、报告文件和回执必须检查；'
            '评论分析需宿主 Python 已有 SnowNLP/jieba，原情感基线加词表修正及分词统计仅供初筛，'
            '需要语义解读或人工复核，不自动回复；依赖缺失须报告，不私自换算法。'
            '规则/小样本/基准局限须在最终报告说明，参考资料不等于实时数据。'
            '本入口仅准备任务；未完成计算和报告不能称业务复盘完成。'
            '不抓取未授权平台、不对外发布、不写入第二套画像/排期库；'
            '画像或下轮策略变更先形成建议，再沿 Studio 原有审批与数据 owner。')
