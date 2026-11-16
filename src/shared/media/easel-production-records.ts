import { easelVideoGatesResultSchema } from './easel-video-gates'
import { easelRemoveBackgroundResultSchema } from './easel-remove-background'
import { easelClipifyResultSchema } from './easel-clipify'
import { easelSpeechResultSchema } from './easel-speech'
import { easelMusicResultSchema } from './easel-music'
import { z } from 'zod'
import { easelShortVideoResultSchema } from './easel-production-short-video-result'
import { easelMotionResultSchema } from './easel-motion'
import { easelMotionFramesResultSchema } from './easel-motion-frames'
import { easelAiImageResultSchema } from './easel-production-ai-image-result'
import { easelScriptTaskSchema, easelScriptCheckSchema } from './easel-production-script-result'
import { easelBatchResultSchema } from './easel-batch'
import { easelAiVideoResultSchema } from './easel-ai-video'
import { easelXhsNoteResultSchema } from './easel-xhs-note'
import { easelMaterialInventoryResultSchema } from './easel-material-inventory'
import { easelAttributionResultSchema } from './easel-attribution'
import { easelTrackingResultSchema } from './easel-tracking'
import { easelPublishAnalysisResultSchema } from './easel-publish-analysis'

export const easelProductionRecordId = z.string().regex(/^[a-f0-9]{32}$/)
export const easelProductionListRequest = z
  .object({
    operation: z.literal('production.list'),
    offset: z.number().int().nonnegative().optional()
  })
  .strict()
export const easelProductionGetRequest = z
  .object({
    operation: z.literal('production.get'),
    id: easelProductionRecordId
  })
  .strict()
export const easelOpenProductionArtifactSchema = z
  .object({
    id: easelProductionRecordId,
    index: z.number().int().nonnegative()
  })
  .strict()
const metadata = z.object({
  id: easelProductionRecordId,
  operation: z.enum([
    'clipify.run',
    'shortvideo.run',
    'videogates.run',
    'motion.render',
    'motion.frames',
    'image.generate',
    'image.remove-bg',
    'aivideo.generate',
    'script.run',
    'batch.run',
    'xhs.run',
    'tts.run',
    'music.run',
    'attribution.run',
    'tracking.run',
    'publish-analysis.run'
  ]),
  createdAt: z.string().datetime({ offset: true }),
  title: z.string().max(160)
})
export const easelProductionRecordSchema = metadata
  .extend({
    value: z.union([
      easelSpeechResultSchema,
      easelMusicResultSchema,
      easelBatchResultSchema,
      easelXhsNoteResultSchema,
      easelMaterialInventoryResultSchema,
      easelAiVideoResultSchema,
      easelShortVideoResultSchema,
      easelVideoGatesResultSchema,
      easelMotionResultSchema,
      easelMotionFramesResultSchema,
      easelAiImageResultSchema,
      easelRemoveBackgroundResultSchema,
      easelClipifyResultSchema,
      easelScriptTaskSchema,
      easelScriptCheckSchema,
      easelAttributionResultSchema,
      easelTrackingResultSchema,
      easelPublishAnalysisResultSchema
    ])
  })
  .strict()
export const easelProductionRecordsResultSchemas = [
  z
    .object({
      kind: z.literal('production_records'),
      items: z.array(metadata.strict()).max(50),
      total: z.number().int().nonnegative(),
      nextOffset: z.number().int().nonnegative().nullable()
    })
    .strict(),
  z.object({ kind: z.literal('production_record'), record: easelProductionRecordSchema }).strict()
] as const
