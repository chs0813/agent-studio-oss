import { z } from 'zod'
import { JsonValueSchema } from './agent-studio/workflow-v2-types'

const boundedWorkflowId = z.string().trim().min(1).max(200)

/**
 * A scheduled automation points at an immutable published Workflow version.
 * Input stays on the reference rather than copying the definition. Legacy
 * reference shapes remain readable for previously saved schedules.
 */
const LegacyAutomationWorkflowRefSchema = z
  .object({
    workflowId: boundedWorkflowId,
    version: z.number().int().positive(),
    // Retained saved schedules only; new binding writes use n8n.
    executionAuthority: z.literal('native_orchestration').optional(),
    input: JsonValueSchema.optional()
  })
  .strict()

export const N8nAutomationWorkflowRefSchema = z
  .object({
    workflowId: boundedWorkflowId,
    version: z.string().uuid(),
    executionAuthority: z.literal('n8n'),
    engineConnectionId: z.string().min(1).max(256),
    webhookPath: z.string().regex(/^studio-automation-[a-zA-Z0-9-]{1,100}$/),
    input: JsonValueSchema.optional()
  })
  .strict()
export const AutomationWorkflowRefSchema = z.union([
  LegacyAutomationWorkflowRefSchema,
  N8nAutomationWorkflowRefSchema
])
export type AutomationWorkflowRef = z.infer<typeof AutomationWorkflowRefSchema>
export type N8nAutomationWorkflowRef = z.infer<typeof N8nAutomationWorkflowRefSchema>
export const N8nAutomationExecutionSchema = N8nAutomationWorkflowRefSchema.omit({
  input: true
}).extend({ executionId: z.string().min(1).nullable() })
export type N8nAutomationExecution = z.infer<typeof N8nAutomationExecutionSchema>
export function isN8nAutomationWorkflowRef(input: unknown): input is N8nAutomationWorkflowRef {
  return N8nAutomationWorkflowRefSchema.safeParse(input).success
}

export function normalizeAutomationWorkflowRef(input: unknown): AutomationWorkflowRef | null {
  if (input === undefined || input === null) {
    return null
  }
  const parsed = AutomationWorkflowRefSchema.safeParse(input)
  if (!parsed.success) {
    throw new Error('automation_workflow_reference_invalid')
  }
  return parsed.data
}

export function isAutomationWorkflowRef(input: unknown): input is AutomationWorkflowRef {
  return AutomationWorkflowRefSchema.safeParse(input).success
}

/** Preserve saved legacy identities while admitting only n8n for new bindings. */
export function assertAutomationWorkflowBindingWrite(
  reference: AutomationWorkflowRef | null,
  previous: AutomationWorkflowRef | null = null
): void {
  if (!reference || reference.executionAuthority === 'n8n') {
    return
  }
  if (
    previous &&
    previous.workflowId === reference.workflowId &&
    previous.version === reference.version &&
    previous.executionAuthority === reference.executionAuthority
  ) {
    return
  }
  throw new Error('automation_legacy_workflow_binding_retired')
}
