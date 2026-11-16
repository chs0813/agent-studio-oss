import { z } from 'zod'
import { easelSourceVideoPipelineSchema } from './easel-source-video-pipeline'

const stageIds = ['prepare-publication', 'publish', 'readback'] as const
export const easelPublicationPipelineSchema = z
  .object({
    kind: z.literal('platform-publication'),
    sourceSha256: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    stages: z
      .array(
        z
          .object({
            id: z.enum(stageIds),
            title: z.string().min(1).max(200),
            prompt: z.string().min(1).max(100_000),
            approvalAfter: z
              .object({
                id: z.literal('confirm-publication'),
                prompt: z.string().min(1).max(100_000)
              })
              .strict()
              .optional()
          })
          .strict()
      )
      .length(3)
  })
  .strict()
  .refine(
    (pipeline) =>
      pipeline.stages.every(
        (stage, index) =>
          stage.id === stageIds[index] &&
          stage.approvalAfter?.id === (index === 0 ? 'confirm-publication' : undefined)
      ),
    { message: 'publication_confirmation_and_stage_order_required' }
  )

export const easelWorkflowSourcePipelineSchema = z.union([
  easelSourceVideoPipelineSchema,
  easelPublicationPipelineSchema
])
export type EaselWorkflowSourcePipeline = z.infer<typeof easelWorkflowSourcePipelineSchema>
export type EaselPublicationPipeline = z.infer<typeof easelPublicationPipelineSchema>
