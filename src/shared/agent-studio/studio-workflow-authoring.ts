import { z } from 'zod'
import { WorkflowDefinitionV2Schema } from './workflow-v2-types'

export const StudioWorkflowDraftWriteSchema = WorkflowDefinitionV2Schema.omit({
  schemaVersion: true,
  version: true,
  lifecycle: true,
  workshopOrigin: true,
  createdAt: true,
  updatedAt: true
}).extend({
  workflowId: z.string().trim().min(1).max(200).optional(),
  expectedVersion: z.number().int().positive().nullable()
})
export type StudioWorkflowDraftWrite = z.infer<typeof StudioWorkflowDraftWriteSchema>

export const StudioWorkflowPublishSchema = z
  .object({
    workflowId: z.string().trim().min(1).max(200),
    expectedVersion: z.number().int().positive()
  })
  .strict()
export type StudioWorkflowPublish = z.infer<typeof StudioWorkflowPublishSchema>

export const StudioWorkflowTemplateCopySchema = z
  .object({
    workflowId: z.string().trim().min(1).max(200),
    version: z.number().int().positive(),
    title: z.string().trim().min(1).max(240).optional()
  })
  .strict()
export type StudioWorkflowTemplateCopy = z.infer<typeof StudioWorkflowTemplateCopySchema>
