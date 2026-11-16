import { z } from 'zod'
import { StudioRoutineSchema } from './studio-routine'
import { JsonValueSchema } from './agent-studio/workflow-v2-types'

const id = z.string().trim().min(1).max(240)
const webhookKey = id.regex(/^[A-Za-z0-9_-]+$/)
const target = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('department'), unitId: id }).strict(),
  z.object({ kind: z.literal('role'), roleId: id }).strict()
])
export const StudioAutomationActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('prompt_agent') }).strict(),
  z
    .object({
      type: z.literal('open_ticket'),
      target,
      title: z.string().trim().min(1).max(200),
      goal: z.string().trim().min(1).max(4000),
      acceptance: z.string().trim().min(1).max(4000),
      routine: StudioRoutineSchema.pick({ id: true, review: true, createdAt: true }).optional()
    })
    .strict(),
  z
    .object({
      type: z.literal('run_workflow'),
      target,
      workflowId: id,
      version: z.number().int().positive(),
      title: z.string().trim().min(1).max(200),
      goal: z.string().trim().min(1).max(4000),
      acceptance: z.string().trim().min(1).max(4000),
      input: JsonValueSchema.optional()
    })
    .strict()
])
export type StudioAutomationAction = z.infer<typeof StudioAutomationActionSchema>
export const StudioAutomationTriggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('schedule') }).strict(),
  z.object({ type: z.literal('webhook'), key: webhookKey }).strict(),
  z
    .object({ type: z.literal('external_issue'), sourceId: id, event: id, label: id.optional() })
    .strict(),
  z
    .object({
      type: z.literal('ticket'),
      event: z.enum(['accepted', 'delivered']),
      kind: id.optional()
    })
    .strict()
])
export type StudioAutomationTrigger = z.infer<typeof StudioAutomationTriggerSchema>
export function requiresStudioAutomationSupport(input: {
  action?: StudioAutomationAction
  trigger?: StudioAutomationTrigger
}): boolean {
  return !!(
    (input.action && input.action.type !== 'prompt_agent') ||
    (input.trigger && input.trigger.type !== 'schedule')
  )
}
const event = { eventId: id, occurredAt: z.number().int().nonnegative() }
export const StudioAutomationEventSchema = z.discriminatedUnion('type', [
  z.object({ ...event, type: z.literal('webhook'), key: webhookKey }).strict(),
  z
    .object({
      ...event,
      type: z.literal('external_issue'),
      sourceId: id,
      event: id,
      labels: z.array(id).max(100).optional()
    })
    .strict(),
  z
    .object({
      ...event,
      type: z.literal('ticket'),
      ticketId: id,
      event: z.enum(['accepted', 'delivered']),
      kind: id
    })
    .strict()
])
export type StudioAutomationEvent = z.infer<typeof StudioAutomationEventSchema>

export function matchesStudioAutomationEvent(
  trigger: StudioAutomationTrigger | undefined,
  event: StudioAutomationEvent
): boolean {
  if (!trigger || trigger.type === 'schedule' || trigger.type !== event.type) {
    return false
  }
  if (trigger.type === 'webhook' && event.type === 'webhook') {
    return trigger.key === event.key
  }
  if (trigger.type === 'external_issue' && event.type === 'external_issue') {
    return (
      trigger.sourceId === event.sourceId &&
      trigger.event === event.event &&
      (!trigger.label || !!event.labels?.includes(trigger.label))
    )
  }
  return (
    trigger.type === 'ticket' &&
    event.type === 'ticket' &&
    trigger.event === event.event &&
    (!trigger.kind || trigger.kind === event.kind)
  )
}
