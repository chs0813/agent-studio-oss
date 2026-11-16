"""Original publishing guidance bound to Studio's existing preparation owners."""
import factory_cli

SKILLS = {'skill-bilibili-upload', 'skill-channels-upload', 'skill-cross-platform-publish',
          'skill-douyin-upload', 'skill-kuaishou-upload', 'skill-livestream', 'skill-my-account',
          'skill-publish-notify', 'skill-publish-scheduler', 'skill-short-link',
          'skill-wechat-publisher', 'skill-xhs-analyzer', 'skill-xhs-comment-reply',
          'skill-xhs-publisher', 'skill-zhihu-answer', 'skill-zhihu-publisher'}


def instructions(paths, *, intent='prepare'):
    if intent != 'prepare':
        from publication_workflow_task import execution_instructions
        return execution_instructions(paths, intent)
    return ('## Studio 发布前准备接线\n'
            '按原平台规范准备稿件、素材、标题/标签/封面、规格检查、风险清单与排期；'
            '保留原公众号主题、图片风格及其它参考，按需读取选中资源，不一次加载全部主题。'
            '本次授权为发布前准备：不登录、不上传远端草稿、不发布/评论/开播/发送通知，'
            '不创建远端短链接；未获得账号/统计数据时标为未知，不能编造登录身份或运营结果。'
            '账号页的六个平台浏览器登录与身份检查复用Studio浏览器owner，小红书使用共享xhs-auth岗位认证任务；'
            '公众号API凭证检查与后台浏览器会话分开。认证身份检查经现有原生插件host账号API，不能调用此Python内容桥冒充浏览器owner。'
            '原whoami和平台浏览器脚本只保留来源，'
            '不能将示例账号、已扫码的旧会话或creator画像视为实际授权。'
            +factory_cli.FILE_CALL+'，读取返回的value。'
            '已有画像用profiles.context；排期用schedule.context/list/create/update/get，'
            '发布前字段核验用schedule.check，检查历史用schedule.checks；选题同理ideas.check/checks。'
            '字段检查不代表账号授权或真实发布成功；准备项保留idea/草稿状态，不能标published。'
            'publish-log.query/stat可读现有记录；publish-log.record只用于真实已发布回执，'
            '发布前准备不写已发日志。原publish_queue由Studio排期和n8n owner接替，'
            '不启动原 Easel 常驻、不新增定时器或第二排期/账号/画像库。'
            '旧配置、脚本、AGENTS及安装入口只作原流程来源，不执行旧根目录/.env/provider/登录入口。'
            '岗位模型沿用当前所选Agent的配置和路由，尊重用户明确选择，不在任务中切换模型；不另配Key，不自行启用其他原生系统；'
            '需外部授权/实时平台数据/真实发布的步骤报告待验，不冒充本次能力已完成。')
