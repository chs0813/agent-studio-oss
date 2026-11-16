import { z } from 'zod'
import {
  StudioExternalTaskItemSchema,
  StudioExternalTaskSourceSchema
} from './studio-external-task-ticket'
import { TaskSourceContextSchema } from './task-source-context-schema'
import { StudioExternalWritebackAttemptSchema } from './studio-external-task-writeback'
export const STUDIO_EXTERNAL_TASK_RUNTIME_CAPABILITY = 'studio.external-task-sources.v1'
export const StudioExternalTaskRuntimeReadSchema = z
  .object({
    context: TaskSourceContextSchema,
    item: StudioExternalTaskItemSchema,
    providerItemId: z.string().min(1).max(240).optional(),
    executionOwnerRevision: z.number().finite().optional()
  })
  .strict()
export const StudioExternalTaskSnapshotSchema = z.object({
  source: StudioExternalTaskSourceSchema,
  title: z.string(),
  body: z.string(),
  automationSourceId: z.string().min(1).max(240).optional(),
  state: z.string(),
  stateId: z.string().optional(),
  stateOptions: z
    .array(z.object({ id: z.string(), name: z.string(), resultStateId: z.string() }))
    .optional(),
  revision: z.string(),
  labels: z.array(z.string()),
  comments: z.array(z.object({ id: z.string(), body: z.string(), url: z.string().optional() }))
})
export const StudioExternalTaskRuntimeMutateSchema = z
  .object({ attempt: StudioExternalWritebackAttemptSchema })
  .strict()
export type StudioExternalTaskRuntimeOwner = {
  read: (
    input: z.infer<typeof StudioExternalTaskRuntimeReadSchema>
  ) => Promise<z.infer<typeof StudioExternalTaskSnapshotSchema>>
  mutate: (
    input: z.infer<typeof StudioExternalTaskRuntimeMutateSchema>
  ) => Promise<void | { accepted: boolean }>
}
