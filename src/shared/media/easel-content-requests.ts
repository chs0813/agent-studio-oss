import { easelPublicationReadSchemas, easelPublicationWriteSchemas } from './easel-publication'
import { easelWechatAccountReadSchema } from './easel-wechat-account'
import { easelConversationReadSchemas } from './easel-conversation'
import { easelOutputViewerRequestSchema } from './easel-output-viewer'
import { easelOutputDeleteRequestSchema } from './easel-output-delete'
import { easelOutputMediaRequestSchema } from './easel-output-media'
import { easelVideoGatesWriteSchema } from './easel-video-gates'
import { easelRemoveBackgroundWriteSchema } from './easel-remove-background'
import { easelProductionListRequest, easelProductionGetRequest } from './easel-production-records'
import { easelVoiceCloneWriteSchema } from './easel-voice-clone'
import { easelPaperSlidesWriteSchema } from './easel-paper-slides'
import { easelDubbingWriteSchema } from './easel-dubbing'
import { easelChaptersWriteSchema } from './easel-chapters'
import { easelSubtitlesWriteSchema } from './easel-subtitles'
import { easelAsrWriteSchema } from './easel-asr'
import { easelClipifyWriteSchema } from './easel-clipify'
import { easelHighlightsWriteSchema } from './easel-highlights'
import { easelReframeWriteSchema } from './easel-reframe'
import { easelIntroOutroWriteSchema } from './easel-intro-outro'
import { easelChromaKeyWriteSchema } from './easel-chromakey'
import { easelSlideshowWriteSchema } from './easel-slideshow'
import { easelBeatSyncWriteSchema } from './easel-beatsync'
import { easelSpeechWriteSchema } from './easel-speech'
import { easelMusicWriteSchema } from './easel-music'
import { z } from 'zod'
import { easelOutputProjectRequestSchema } from './easel-output-metadata'
import {
  easelOutputBrowseRequestSchema,
  easelOutputProjectReadSchema,
  easelOutputPreviewRequestSchema
} from './easel-output-directory'
import { easelProfileReadRequests, easelProfileWriteRequests } from './easel-profiles'
import {
  easelAssetScanSchema,
  easelAssetTagSchema,
  easelAssetSearchSchema,
  easelAssetReportSchema,
  easelAssetOrganizeSchema
} from './easel-asset-catalogue'
import { easelMigrationIdSchema } from './easel-content-migrations'
import { easelPlanningReadSchemas, easelPlanningWriteSchemas } from './easel-planning-requests'
import { easelTrendsReadSchemas, easelTrendsWriteSchema } from './easel-trends'
import { easelRssReadSchemas, easelRssWriteSchemas } from './easel-rss'
import { easelNewsReadSchemas, easelNewsWriteSchemas } from './easel-news'
import { easelTextReadSchemas } from './easel-text'
import { easelDocumentWriteSchema } from './easel-documents'
import { easelGzhWriteSchema } from './easel-gzh'
import { easelMindmapWriteSchema } from './easel-mindmap'
import { easelInfographicWriteSchema } from './easel-infographic'
import { easelDataReportWriteSchema } from './easel-data-report'
import { easelChartsWriteSchema } from './easel-charts'
import { easelAttributionWriteSchema } from './easel-attribution'
import { easelTrackingWriteSchema } from './easel-tracking'
import { easelPublishAnalysisWriteSchema } from './easel-publish-analysis'
import {
  easelCalendarUpcomingRequest,
  easelCalendarSeedRequest,
  easelCalendarImportRequest,
  easelCalendarRecordPublishRequest
} from './easel-calendar-events'
import {
  easelPublishLogRecordRequest,
  easelPublishLogQueryRequest,
  easelPublishLogStatRequest
} from './easel-publish-log'
import { easelCardsWriteSchema } from './easel-cards'
import { easelShortVideoWriteSchema } from './easel-production-short-video'
import { easelMotionWriteSchema } from './easel-motion'
import { easelMotionFramesWriteSchema } from './easel-motion-frames'
import { easelAiImageWriteSchema } from './easel-production-ai-image'
import { easelAiVideoWriteSchema } from './easel-ai-video'
import { easelScriptWriteSchema } from './easel-production-script'
import { easelBatchWriteSchema } from './easel-batch'
import { easelXhsNoteWriteSchema } from './easel-xhs-note'
import { easelWorkflowReadSchemas } from './easel-workflow-recipes'
import { easelEnvironmentReadSchema } from './easel-environment'
import { easelStudioDoctorReadSchema } from './easel-studio-doctor'
import { easelBreakdownReadSchema, easelBreakdownWriteSchema } from './easel-breakdown'

const name = z.string().min(1).max(180)
const text = z.string().max(1024 * 1024)
const offset = z.number().int().nonnegative().default(0)
const id = z.string().regex(/^[a-f0-9]{32}$/)
export const easelTemplateCategorySchema = z.enum([
  'xiaohongshu',
  'weibo',
  'douyin',
  'zhihu',
  'wechat',
  'x',
  'general'
])
const templateFields = {
  name,
  category: easelTemplateCategorySchema.optional(),
  content: text.optional(),
  description: z.string().max(4000).optional(),
  profile: name.optional()
}

export const easelContentReadSchema = z.discriminatedUnion('operation', [
  ...easelConversationReadSchemas,
  easelWechatAccountReadSchema,
  ...easelPublicationReadSchemas,
  easelBreakdownReadSchema,
  easelEnvironmentReadSchema,
  easelStudioDoctorReadSchema,
  easelAssetSearchSchema,
  easelAssetReportSchema,
  ...easelWorkflowReadSchemas,
  easelProductionListRequest,
  easelProductionGetRequest,
  ...easelTextReadSchemas,
  ...easelNewsReadSchemas,
  ...easelRssReadSchemas,
  ...easelTrendsReadSchemas,
  ...easelPlanningReadSchemas,
  easelCalendarUpcomingRequest,
  easelPublishLogQueryRequest,
  easelPublishLogStatRequest,
  z.object({ operation: z.literal('migrations.list'), offset }).strict(),
  z.object({ operation: z.literal('migrations.get'), id: easelMigrationIdSchema, offset }).strict(),
  z
    .object({
      operation: z.literal('skills.list'),
      offset,
      query: z.string().max(300).optional(),
      layer: z
        .enum(['study', 'plan', 'produce', 'publish', 'attribute', 'general', 'other'])
        .optional()
    })
    .strict(),
  z.object({ operation: z.literal('skills.get'), name }).strict(),
  z
    .object({
      operation: z.literal('skills.prepare'),
      name,
      input: z.string().trim().min(1).max(16000),
      profile: name.optional()
    })
    .strict(),
  ...easelProfileReadRequests,
  z
    .object({
      operation: z.literal('templates.list'),
      category: easelTemplateCategorySchema.optional(),
      offset
    })
    .strict(),
  z.object({ operation: z.literal('templates.get'), name }).strict(),
  z
    .object({ operation: z.literal('assets.list'), archived: z.boolean().default(false), offset })
    .strict(),
  z.object({ operation: z.literal('assets.get'), id }).strict(),
  easelOutputProjectRequestSchema,
  easelOutputBrowseRequestSchema,
  easelOutputProjectReadSchema,
  easelOutputPreviewRequestSchema,
  easelOutputMediaRequestSchema,
  easelOutputViewerRequestSchema,
  z.object({ operation: z.literal('assets.readText'), id }).strict()
])

export const easelContentWriteSchema = z.discriminatedUnion('operation', [
  ...easelPublicationWriteSchemas,
  easelBreakdownWriteSchema,
  easelOutputDeleteRequestSchema,
  easelAssetScanSchema,
  easelAssetTagSchema,
  easelAssetOrganizeSchema,
  easelBatchWriteSchema,
  easelXhsNoteWriteSchema,
  easelShortVideoWriteSchema,
  easelVideoGatesWriteSchema,
  easelMotionWriteSchema,
  easelMotionFramesWriteSchema,
  easelAiImageWriteSchema,
  easelRemoveBackgroundWriteSchema,
  easelAiVideoWriteSchema,
  easelScriptWriteSchema,
  easelSpeechWriteSchema,
  easelVoiceCloneWriteSchema,
  easelPaperSlidesWriteSchema,
  easelDubbingWriteSchema,
  easelChaptersWriteSchema,
  easelSubtitlesWriteSchema,
  easelAsrWriteSchema,
  easelClipifyWriteSchema,
  easelHighlightsWriteSchema,
  easelReframeWriteSchema,
  easelIntroOutroWriteSchema,
  easelChromaKeyWriteSchema,
  easelSlideshowWriteSchema,
  easelBeatSyncWriteSchema,
  easelMusicWriteSchema,
  easelDocumentWriteSchema,
  easelGzhWriteSchema,
  easelMindmapWriteSchema,
  easelInfographicWriteSchema,
  easelDataReportWriteSchema,
  easelChartsWriteSchema,
  easelAttributionWriteSchema,
  easelTrackingWriteSchema,
  easelPublishAnalysisWriteSchema,
  easelCardsWriteSchema,
  ...easelNewsWriteSchemas,
  ...easelRssWriteSchemas,
  easelTrendsWriteSchema,
  ...easelPlanningWriteSchemas,
  easelCalendarSeedRequest,
  easelCalendarImportRequest,
  easelCalendarRecordPublishRequest,
  easelPublishLogRecordRequest,
  z
    .object({ operation: z.literal('migrations.plan'), sourcePath: z.string().min(1).max(4096) })
    .strict(),
  z.object({ operation: z.literal('migrations.apply'), id: easelMigrationIdSchema }).strict(),
  z.object({ operation: z.literal('migrations.rollback'), id: easelMigrationIdSchema }).strict(),
  ...easelProfileWriteRequests,
  z.object({ operation: z.literal('templates.save'), ...templateFields, content: text }).strict(),
  z.object({ operation: z.literal('templates.edit'), ...templateFields }).strict(),
  z.object({ operation: z.literal('templates.delete'), name }).strict(),
  z
    .object({
      operation: z.literal('templates.use'),
      name,
      values: z.record(z.string(), z.json()).default({}),
      outputPath: name.optional()
    })
    .strict(),
  z
    .object({
      operation: z.literal('assets.import'),
      paths: z.array(z.string().min(1).max(4096)).min(1).max(50)
    })
    .strict(),
  z.object({ operation: z.literal('assets.select'), ids: z.array(id).max(50) }).strict(),
  z.object({ operation: z.literal('assets.archive'), id, archived: z.boolean() }).strict()
])

export type EaselContentRead = z.infer<typeof easelContentReadSchema>
export type EaselContentWrite = z.infer<typeof easelContentWriteSchema>
export type EaselContentRequest = EaselContentRead | EaselContentWrite
