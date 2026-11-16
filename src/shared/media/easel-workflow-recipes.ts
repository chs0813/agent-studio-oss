import { z } from 'zod'
import { N8nReviewTaskCreateSchema } from '../workflow-n8n-review-task'
import { easelWorkflowSourcePipelineSchema } from './easel-publication-pipeline'

export const easelReviewDraftSchema = z
  .object({
    title: N8nReviewTaskCreateSchema.shape.title,
    prompt: N8nReviewTaskCreateSchema.shape.prompt,
    reviewCriteria: N8nReviewTaskCreateSchema.shape.reviewCriteria
  })
  .strict()

const operatingRecipeId = z.enum([
  'short-video-production',
  'source-video-production',
  'operating-plan',
  'content-preflight',
  'cross-platform-reuse',
  'performance-review'
])
const recipeId = z.enum([...operatingRecipeId.options, 'platform-publication'])
const sha = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const easelWorkflowReadSchemas = [
  z.object({ operation: z.literal('workflows.list') }).strict(),
  z
    .object({
      operation: z.literal('workflows.prepare'),
      id: operatingRecipeId,
      input: z.string().trim().min(1).max(16000),
      profile: z.string().trim().min(1).max(160).optional()
    })
    .strict()
] as const
export const easelWorkflowResultSchemas = [
  z
    .object({
      kind: z.literal('workflow_recipes'),
      items: z.array(
        z
          .object({
            id: operatingRecipeId,
            title: z.string(),
            description: z.string(),
            skills: z.array(z.string())
          })
          .strict()
      )
    })
    .strict(),
  z
    .object({
      kind: z.literal('workflow_task'),
      workspacePath: z.string().min(1),
      id: recipeId,
      title: z.string(),
      input: z.string(),
      profile: z.string().nullable(),
      prompt: z.string().max(100000),
      reviewDraft: easelReviewDraftSchema.nullable().optional(),
      sourcePipeline: easelWorkflowSourcePipelineSchema.optional(),
      steps: z
        .array(
          z
            .object({
              skill: z.string(),
              sha256: sha,
              references: z.array(z.object({ filename: z.string(), sha256: sha }).strict())
            })
            .strict()
        )
        .min(1)
    })
    .strict()
    .refine(
      (task) => {
        if (task.id === 'platform-publication') {
          return !!task.sourcePipeline && 'kind' in task.sourcePipeline
        }
        if (task.id === 'source-video-production') {
          return !!task.sourcePipeline && !('kind' in task.sourcePipeline)
        }
        return !task.sourcePipeline
      },
      { message: 'matching_workflow_source_pipeline_required' }
    )
] as const
