"""Keep original themes and professional workflow under existing content/template ownership."""
from pathlib import Path
import factory_cli


def instructions(paths):
    modules = Path(__file__).resolve().parent
    root = modules / 'vendor/skills/gzh-design'
    return ('## 公众号排版共享接线\n保留完整原SKILL、主题组件库、通用组件、格式归一化与自定义主题两条工作流。'
            '本入口准备原岗位任务，不代替生成或审稿；原规则中的全自动模式、主题确认、章节编号、关键词下划线、'
            '唯一署名、正文内容不遗漏、ERROR/WARNING清零和富文本复制必须保留。'
            '只用当前工作区'+str(paths.workspace)+'的输入和输出，不修改原输入或上游只读组件库。'
            '按需读原资源'+str(root)+'；HTML从选中主题和common-components取，不凭记忆重写另一套排版引擎。'
            'DOCX先用原scripts/extract_docx.py实际提取Markdown和图片，显式指定新的工作区-o路径；'
            'PDF按原format-normalize分页读取，txt/富文本按原规则归一化；非全自动模式须确认结构。'
            '默认文件命名保留原文件名_排版_主题中文名(主题ID).html及另存的_预览.html；'
            '尾部完整使用原签名组件，作者/简介未给保留{{作者名}}/{{简介}}，不虚构，'
            '原点赞、在看、转发互动文案仅尾部一处；原主题不把H1放正文时仍保留源标题供平台手填。'
            '平台正文只交付section片段，预览页另存，不能把含脚本的预览当待粘贴正文。'
            '公共能力'+factory_cli.FILE_CALL+'，返回的value为实际结果。'
            '先{"operation":"gzh.run","mode":"validate","inputPath":"实际正文.html"}，'
            '检查valid、errors、warnings和spanLeafCount；valid必须true，否则回原组件修正。'
            '再mode=preview并加outputPath="outputs/主题/实际预览.html"，检查files实际路径/字节/SHA、'
            'inputSha256、sourceHashes和embeddedImages；原wrap_preview与复制按钮保留，已有目标拒绝覆盖。'
            '缺少资源或权限如实报告，不能自己声明合规或伪造文件回执。'
            '自定义主题仅在本工作区新目录保存theme预览、theme文档和theme-index；'
            '先按原theme-generator做整页确认，再用原component_lint.py检查该目录的references；'
            '确认后通过既有templates.save/edit持久化主题正文与索引，后续templates.get/use读回。'
            '不修改安装包或新增第二主题存储owner；未确认不能自动覆盖既有主题。'
            '最后链接真实干净正文、预览和校验结果，说明打开预览→复制到公众号→人工粘贴，'
            '只做发布前准备，不发布、不通知、不新建账号，不虚构已在公众号编辑器验收。')
