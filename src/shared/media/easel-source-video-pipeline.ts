import { z } from 'zod'

export const EASEL_SOURCE_VIDEO_TEMPLATE_ID = 'easel-source-video-production'

export const easelVideoStages = [
  'ingest',
  'transcribe',
  'scenes',
  'design-table',
  'scaffold',
  'build',
  'verify',
  'preview',
  'render',
  'deliver'
] as const
export const easelSourceVideoPipelineSchema = z
  .object({
    sourceSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    stages: z
      .array(
        z
          .object({
            id: z.enum(easelVideoStages),
            title: z.string().min(1).max(200),
            prompt: z.string().min(1).max(100_000),
            approvalAfter: z
              .object({
                id: z.enum(['checkpoint-1', 'checkpoint-2']),
                prompt: z.string().min(1).max(100_000)
              })
              .strict()
              .optional()
          })
          .strict()
      )
      .length(10)
  })
  .strict()
  .refine(
    (pipeline) =>
      pipeline.stages.every((stage, index) => {
        const checkpoint =
          stage.id === 'design-table'
            ? 'checkpoint-1'
            : stage.id === 'preview'
              ? 'checkpoint-2'
              : undefined
        return stage.id === easelVideoStages[index] && stage.approvalAfter?.id === checkpoint
      }),
    { message: 'original_whole_film_stage_order_and_checkpoints_required' }
  )
export type EaselSourceVideoPipeline = z.infer<typeof easelSourceVideoPipelineSchema>
