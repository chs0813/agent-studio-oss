import { z } from 'zod'
import { easelRssReadSchemas, easelRssWriteSchemas } from '../../shared/media/easel-rss'
import { easelNewsReadSchemas, easelNewsWriteSchemas } from '../../shared/media/easel-news'
import { easelTrendsReadSchemas, easelTrendsWriteSchema } from '../../shared/media/easel-trends'

const rss = z.union([...easelRssReadSchemas, ...easelRssWriteSchemas])
const news = z.union([...easelNewsReadSchemas, ...easelNewsWriteSchemas])
const trends = z.union([...easelTrendsReadSchemas, easelTrendsWriteSchema])

export const easelRssNativeTool = {
  name: 'easel_rss',
  description:
    'Original RSS settings/latest/get/prepare/configure/fetch/export/saveIdea through the bound workspace owner. Read settings first; fetch accepts HTTP(S) subscriptions without credentials or a workspace feedFile. Preserve actual item IDs, source URL, publication/fetch timestamps and per-source errors. Export creates new outputs; saveIdea reuses the existing planning dataset. Preparation is not content generation. No independent scheduler, caller/workspace override or public posting.',
  inputSchema: z.toJSONSchema(rss)
}
export const easelNewsNativeTool = {
  name: 'easel_news',
  description:
    'Original news catalog/latest/fetch/get/enrich/export/prepare/saveIdea through the bound workspace owner. Select existing source codes from catalog; retain source/body status, URLs and timestamps. smart_fill is original fallback, not a keyword match or fact verification. Report unavailable and stale sources honestly. SaveIdea uses the existing planning dataset; preparing a task does not generate content. No account authorization, independent collector, public posting or caller/workspace override.',
  inputSchema: z.toJSONSchema(news)
}
export const easelTrendsNativeTool = {
  name: 'easel_trends',
  description:
    'Original trends list/get/prepare/saveIdea for weibo,douyin,zhihu,bilibili,baidu,toutiao through the bound workspace owner. Preserve each platform availability, source URL, fetchedAt, stale and errors; a cached rank is not a verified current trend. Use actual platform/title before saving or preparing. Reuses the existing cache and planning dataset, without public interaction, account access, another scheduler or caller/workspace override.',
  inputSchema: z.toJSONSchema(trends)
}
export const parseEaselRssNativeRequest = (value: unknown) => rss.parse(value)
export const parseEaselNewsNativeRequest = (value: unknown) => news.parse(value)
export const parseEaselTrendsNativeRequest = (value: unknown) => trends.parse(value)
