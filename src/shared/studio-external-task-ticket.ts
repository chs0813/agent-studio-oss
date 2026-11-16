import { z } from 'zod'
import { TaskSourceContextSchema } from './task-source-context-schema'
import {
  StudioTicketAssigneeSchema,
  StudioTicketProjectRefSchema
} from './studio-ticket-work-fields'

const text = (max: number) => z.string().trim().min(1).max(max)
export const StudioExternalTaskUrlSchema = z
  .string()
  .url()
  .max(4000)
  .refine((value) => {
    try {
      const url = new URL(value)
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password
    } catch {
      return false
    }
  })
export const StudioExternalTaskItemSchema = z
  .object({
    kind: z.enum(['issue', 'pull_request']),
    id: text(240)
  })
  .strict()
export const StudioExternalTaskSourceSchema = z
  .object({
    kind: z.literal('external_issue'),
    context: TaskSourceContextSchema,
    item: StudioExternalTaskItemSchema,
    providerItemId: text(240),
    executionOwnerRevision: z.number().finite().optional(),
    url: StudioExternalTaskUrlSchema
  })
  .strict()
export const StudioExternalTaskImportSchema = z
  .object({
    sourceContext: TaskSourceContextSchema,
    item: StudioExternalTaskItemSchema,
    department: text(80),
    assignee: StudioTicketAssigneeSchema.optional(),
    projectRef: StudioTicketProjectRefSchema,
    goal: text(4000).optional(),
    acceptance: text(4000).optional()
  })
  .strict()
export const StudioExternalTaskReadSchema = z.object({ ticketId: text(240) }).strict()
export type StudioExternalTaskItem = z.infer<typeof StudioExternalTaskItemSchema>
export type StudioExternalTaskSource = z.infer<typeof StudioExternalTaskSourceSchema>
export type StudioExternalTaskSourceSelector = Pick<
  StudioExternalTaskSource,
  'context' | 'item'
> & { providerItemId?: string; executionOwnerRevision?: number }
export type StudioExternalTaskImport = z.infer<typeof StudioExternalTaskImportSchema>
export type StudioExternalTaskSnapshot = {
  source: StudioExternalTaskSource
  title: string
  body: string
  automationSourceId?: string
  state: string
  stateId?: string
  stateOptions?: { id: string; name: string; resultStateId: string }[]
  revision: string
  labels: string[]
  comments: { id: string; body: string; url?: string }[]
}
