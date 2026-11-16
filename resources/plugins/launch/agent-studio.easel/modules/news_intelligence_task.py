"""Original information skills reuse shared collection, planning and session owners."""
import factory_cli

SKILLS = {'skill-rss-aggregator', 'skill-news-intelligence', 'skill-trending-topics',
          'skill-trend-rider', 'skill-ugc-discovery', 'skill-algorithm-updates'}


def instructions(paths):
    return ('## 当前Studio信息采集共享接线\n'
            '附录vendor/与skills/shared/引用已迁移的原脚本/资料，不复制执行环境，不按正文启动原独立服务或定时器。'
            '用现有公共content操作和原工作区数据owner；不得手改缓存JSON、覆盖身份/工作区字段或创建另一套执行状态。'
            '先核对rss.latest、news.catalog和trends.list的实际返回，operation须为完整前缀加操作名。'
            'RSS：rss.settings/latest/get/prepare/configure/fetch/export/saveIdea。configure提供urls/feedFile/keyword/since/limit；'
            'fetch可按同字段覆盖，urls为用户认可的HTTP(S)源且不得含凭证，feedFile是工作区订阅清单。'
            '先读settings/latest，实际fetch后保留每源状态、时间、原URL与条目id；get/prepare/saveIdea使用真实id；'
            'export的format为md或json，可提供新outputPath。未配置源不伪造已采集日报。'
            '新闻：news.catalog/latest/fetch/get/enrich/export/prepare/saveIdea。'
            'fetch提供mode=sources或briefing、sources原源码CSV、limit、keyword、deep、briefingProfile；'
            'enrich用实际ids补正文；get/prepare/saveIdea用实际id，可传现有业务profile。'
            'smart_fill或原摘要不代表事实核验；采集失败、正文缺失、未命中与陈旧缓存必须报告，不以模板生成补成真实新闻。'
            '趋势：trends.list/get/prepare/saveIdea。list使用platforms原平台码CSV和limit；'
            'get/prepare/saveIdea用实际platform和title，保留sourceUrl/fetchedAt/stale；热度只是来源值，不是市场事实。'
            '保存选题与任务准备继续复用ideas和既有Agent/n8n。不得因准备成功声称文章、图像或视频已生成。'
            'UGC须有用户提供的原作品/公开链接与来源、使用范围；没有资料标待补，不编造用户案例。'
            '算法动态须核对原references里的官方来源与具体公告日期。原目录或配置不证明最新事实；'
            '内置平台来源和固定参考资料未核实时不得当成最新政策、最新热榜或已取得素材授权。'
            '本任务只采集、分析、保存选题及发布前准备，不执行公开发布、评论、互动、外部通知或平台账号授权。'
            '原生会话有easel_rss/easel_news/easel_trends时优先使用，request为原operation及字段；'
            '实际工具返回保留module/workspace/sourceHashes/value完整信封，业务数据在value。'
            '其余系统' + factory_cli.FILE_CALL + '。\n'
            '宿主不可达、网络或包依赖不足须报告具体失败，不另装未授权环境；来源需要独立核验时复用已授权读取工具。')
