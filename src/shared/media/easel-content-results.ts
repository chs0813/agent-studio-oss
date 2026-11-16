import { easelPublicationResultSchemas } from './easel-publication'
import { easelWechatAccountResultSchema } from './easel-wechat-account'
import { easelConversationResultSchemas } from './easel-conversation'
import { easelOutputViewerResultSchema } from './easel-output-viewer'
import { easelOutputDeleteResultSchema } from './easel-output-delete'
import { easelOutputMediaResultSchema } from './easel-output-media'
import { easelVideoGatesResultSchema } from './easel-video-gates'
import { easelContentSourceHashes } from './easel-content-source-hashes'
import { easelRemoveBackgroundResultSchema as removeBgResult } from './easel-remove-background'
import { productionSourceHashes } from './easel-production-result-fields'
import { easelProductionRecordsResultSchemas } from './easel-production-records'
import { easelVoiceCloneResultSchema } from './easel-voice-clone'
import { easelPaperSlidesResultSchema } from './easel-paper-slides'
import { easelDubbingResultSchema } from './easel-dubbing'
import { easelChaptersResultSchema } from './easel-chapters'
import { easelSubtitlesResultSchema } from './easel-subtitles'
import { easelAsrResultSchema } from './easel-asr'
import { easelClipifyResultSchema } from './easel-clipify'
import { easelHighlightsResultSchema } from './easel-highlights'
import { easelReframeResultSchema } from './easel-reframe'
import { easelIntroOutroResultSchema } from './easel-intro-outro'
import { easelChromaKeyResultSchema } from './easel-chromakey'
import { easelSlideshowResultSchema } from './easel-slideshow'
import { easelBeatSyncResultSchema } from './easel-beatsync'
import { easelMusicResultSchema } from './easel-music'
import { easelSpeechResultSchema } from './easel-speech'
import { z } from 'zod'
import { easelOutputProjectMetadataSchema } from './easel-output-metadata'
import {
  easelOutputDirectoryResultSchema,
  easelOutputPreviewResultSchema
} from './easel-output-directory'
import { easelProfileResults } from './easel-profiles'
import {
  easelAssetCatalogueFields,
  easelAssetReportResultSchema,
  easelAssetArchiveResultSchema
} from './easel-asset-catalogue'
import { easelShortVideoResultSchema } from './easel-production-short-video-result'
import { easelMotionResultSchema } from './easel-motion'
import { easelMotionFramesResultSchema } from './easel-motion-frames'
import { easelAiImageResultSchema } from './easel-production-ai-image-result'
import { easelAiVideoResultSchema } from './easel-ai-video'
import { easelScriptTaskSchema, easelScriptCheckSchema } from './easel-production-script-result'
import { easelMigrationListSchema, easelMigrationResultSchema } from './easel-content-migrations'
import { easelTemplateCategorySchema } from './easel-content-requests'
import { easelPlanningResultSchemas } from './easel-planning-results'
import { easelTrendsResultSchema, easelTrendResultSchema } from './easel-trends'
import { easelRssResultSchemas } from './easel-rss'
import { easelNewsResultSchemas } from './easel-news'
import { easelTextResultSchemas } from './easel-text'
import { easelDocumentResultSchema } from './easel-documents'
import { easelGzhResultSchema } from './easel-gzh'
import { easelMindmapResultSchema } from './easel-mindmap'
import { easelInfographicResultSchema } from './easel-infographic'
import { easelDataReportResultSchema } from './easel-data-report'
import { easelChartsResultSchema } from './easel-charts'
import { easelAttributionResultSchema } from './easel-attribution'
import { easelTrackingResultSchema } from './easel-tracking'
import { easelPublishAnalysisResultSchema } from './easel-publish-analysis'
import { easelCalendarUpdateResult } from './easel-calendar-events'
import { easelPublishLogResult } from './easel-publish-log'
import { easelCardsResultSchema } from './easel-cards'
import { easelBatchResultSchema } from './easel-batch'
import { easelXhsNoteResultSchema } from './easel-xhs-note'
import { easelMaterialInventoryResultSchema } from './easel-material-inventory'
import { easelWorkflowResultSchemas } from './easel-workflow-recipes'
import { easelEnvironmentResultSchema } from './easel-environment'
import { easelStudioDoctorResultSchema } from './easel-studio-doctor'

const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/)
const skillEntry = z
  .object({
    name: z.string(),
    displayName: z.string().optional(),
    description: z.string(),
    layer: z.string(),
    sha256: sha,
    taskReady: z.boolean().default(false)
  })
  .strict()
const paging = {
  total: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable()
}
const file = z
  .object({
    filename: z.string(),
    byteLength: z.number().int().nonnegative(),
    sha256: sha.nullable()
  })
  .strict()
const template = z
  .object({
    name: z.string(),
    category: easelTemplateCategorySchema,
    description: z.string(),
    profile: z.string(),
    created: z.string(),
    usage_count: z.number().int().nonnegative(),
    variables: z.array(z.string()),
    path: z.string()
  })
  .passthrough()
const asset = z
  .object({
    id: z.string().regex(/^[a-f0-9]{32}$/),
    name: z.string(),
    path: z.string(),
    kind: z.enum(['image', 'video', 'audio', 'text', 'binary']),
    mediaType: z.string(),
    byteLength: z.number().int().nonnegative(),
    sha256: sha,
    archived: z.boolean(),
    createdAt: z.string(),
    origin: z.enum(['upload', 'output']),
    assetType: easelAssetCatalogueFields.assetType.optional(),
    platform: easelAssetCatalogueFields.platform.optional(),
    date: easelAssetCatalogueFields.date.optional(),
    tags: easelAssetCatalogueFields.tags.optional()
  })
  .strict()
const contentValue = z.discriminatedUnion('kind', [
  ...easelConversationResultSchemas,
  ...easelPublicationResultSchemas,
  easelOutputDeleteResultSchema,
  easelOutputDirectoryResultSchema,
  easelOutputPreviewResultSchema,
  easelOutputMediaResultSchema,
  easelOutputViewerResultSchema,
  easelEnvironmentResultSchema,
  easelAssetReportResultSchema,
  easelAssetArchiveResultSchema,
  ...easelWorkflowResultSchemas,
  easelDocumentResultSchema,
  easelGzhResultSchema,
  easelMindmapResultSchema,
  easelInfographicResultSchema,
  easelDataReportResultSchema,
  easelAttributionResultSchema,
  easelTrackingResultSchema,
  easelPublishAnalysisResultSchema,
  easelCardsResultSchema,
  ...easelTextResultSchemas,
  ...easelNewsResultSchemas,
  ...easelRssResultSchemas,
  easelTrendsResultSchema,
  easelTrendResultSchema,
  ...easelPlanningResultSchemas,
  easelCalendarUpdateResult,
  easelPublishLogResult,
  easelMigrationListSchema,
  easelMigrationResultSchema,
  z
    .object({
      kind: z.literal('skill_task'),
      name: z.string(),
      input: z.string(),
      profile: z.string().nullable(),
      prompt: z.string(),
      skillSha256: sha,
      references: z.array(z.object({ filename: z.string(), sha256: sha }).strict())
    })
    .strict(),
  z
    .object({
      kind: z.literal('skills'),
      items: z.array(skillEntry),
      ...paging
    })
    .strict(),
  z
    .object({
      kind: z.literal('skill'),
      entry: skillEntry,
      content: z.string(),
      markdown: z.string()
    })
    .strict(),
  z
    .object({
      kind: z.literal('profiles'),
      selected: z.string().nullable(),
      items: z.array(z.object({ name: z.string(), description: z.string() }).strict()),
      ...paging
    })
    .strict(),
  z.object({ kind: z.literal('profile'), name: z.string(), files: z.array(file) }).strict(),
  z.object({ kind: z.literal('selection'), selected: z.string().nullable() }).strict(),
  z.object({ kind: z.literal('profile_context'), name: z.string(), content: z.string() }).strict(),
  z
    .object({
      kind: z.literal('profile_file'),
      name: z.string(),
      filename: z.string(),
      content: z.string()
    })
    .strict(),
  ...easelProfileResults,
  z.object({ kind: z.literal('templates'), items: z.array(template), ...paging }).strict(),
  z.object({ kind: z.literal('template'), entry: template, content: z.string() }).strict(),
  z
    .object({
      kind: z.literal('template_use'),
      entry: template,
      content: z.string(),
      warning: z.string(),
      output: z
        .object({ path: z.string(), byteLength: z.number().int().nonnegative(), sha256: sha })
        .strict()
        .nullable()
    })
    .strict(),
  z
    .object({
      kind: z.literal('assets'),
      items: z.array(asset),
      selected: z.array(z.string()),
      failures: z.array(z.object({ name: z.string(), reason: z.string() }).strict()).optional(),
      ...paging
    })
    .strict(),
  z.object({ kind: z.literal('asset_selection'), selected: z.array(z.string()) }).strict(),
  z.object({ kind: z.literal('asset'), entry: asset }).strict(),
  z
    .object({
      kind: z.literal('asset_project'),
      project: easelOutputProjectMetadataSchema.nullable()
    })
    .strict(),
  z.object({ kind: z.literal('asset_text'), entry: asset, content: z.string() }).strict()
])

const contentResultSchema = z
  .object({
    // Direct CLI callers receive their physical root; the public facade projects only its name.
    workspace: z.object({ name: z.string() }),
    module: z.literal('easel.content'),
    sourceHashes: easelContentSourceHashes,
    value: contentValue
  })
  .strict()
const mediaContentResultSchema = contentResultSchema.extend({
  sourceHashes: productionSourceHashes
})

export const easelContentResultSchema = z.union([
  mediaContentResultSchema.extend({ value: easelWechatAccountResultSchema }),
  mediaContentResultSchema.extend({ value: easelStudioDoctorResultSchema }),
  contentResultSchema.extend({ value: easelChartsResultSchema }),
  mediaContentResultSchema.extend({ value: easelBatchResultSchema }),
  mediaContentResultSchema.extend({ value: easelXhsNoteResultSchema }),
  mediaContentResultSchema.extend({ value: easelMaterialInventoryResultSchema }),
  ...easelProductionRecordsResultSchemas.map((value) => mediaContentResultSchema.extend({ value })),
  mediaContentResultSchema.extend({ value: easelShortVideoResultSchema }),
  mediaContentResultSchema.extend({ value: easelVideoGatesResultSchema }),
  mediaContentResultSchema.extend({ value: easelMotionResultSchema }),
  mediaContentResultSchema.extend({ value: easelMotionFramesResultSchema }),
  mediaContentResultSchema.extend({ value: z.union([easelAiImageResultSchema, removeBgResult]) }),
  mediaContentResultSchema.extend({ value: easelAiVideoResultSchema }),
  contentResultSchema.extend({ value: easelScriptTaskSchema }),
  contentResultSchema.extend({ value: easelScriptCheckSchema }),
  contentResultSchema,
  mediaContentResultSchema.extend({ value: easelVoiceCloneResultSchema }),
  mediaContentResultSchema.extend({ value: easelPaperSlidesResultSchema }),
  mediaContentResultSchema.extend({ value: easelDubbingResultSchema }),
  mediaContentResultSchema.extend({ value: easelChaptersResultSchema }),
  mediaContentResultSchema.extend({ value: easelSubtitlesResultSchema }),
  mediaContentResultSchema.extend({ value: easelAsrResultSchema }),
  mediaContentResultSchema.extend({ value: easelClipifyResultSchema }),
  mediaContentResultSchema.extend({ value: easelHighlightsResultSchema }),
  mediaContentResultSchema.extend({ value: easelReframeResultSchema }),
  mediaContentResultSchema.extend({ value: easelIntroOutroResultSchema }),
  mediaContentResultSchema.extend({ value: easelChromaKeyResultSchema }),
  mediaContentResultSchema.extend({ value: easelSlideshowResultSchema }),
  mediaContentResultSchema.extend({ value: easelBeatSyncResultSchema }),
  mediaContentResultSchema.extend({ value: easelMusicResultSchema }),
  mediaContentResultSchema.extend({ value: easelSpeechResultSchema })
])
export type EaselContentResult = z.infer<typeof easelContentResultSchema>
