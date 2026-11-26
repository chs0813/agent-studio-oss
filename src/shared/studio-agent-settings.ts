import { z } from 'zod'

/**
 * One Agent's model, thinking level and execution permission, read and written wherever the
 * Agent is configured (organization dialog, chat panel, composer). Main owns the storage.
 */
export type StudioAgentSettings = {
  model: string | null
  effort: string | null
  permission: string | null
}

export type StudioAgentSettingsSystem = 'claude' | 'codex'

export const STUDIO_AGENT_PERMISSIONS: Record<StudioAgentSettingsSystem, readonly string[]> = {
  claude: ['default', 'auto', 'acceptEdits', 'dontAsk', 'plan', 'bypassPermissions'],
  codex: ['read-only', 'workspace-write', 'danger-full-access']
}

export const STUDIO_AGENT_EFFORTS: Record<StudioAgentSettingsSystem, readonly string[]> = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh']
}

export function studioAgentSettingsSystem(system: string): StudioAgentSettingsSystem | null {
  return system === 'claude' || system === 'codex' ? system : null
}

const value = z.string().trim().min(1).max(120)

export const StudioAgentSettingsRequestSchema = z
  .object({ agentId: z.string().min(1).max(160), system: z.enum(['claude', 'codex']) })
  .strict()

export const StudioAgentSettingsWriteSchema = z
  .object({
    agentId: z.string().min(1).max(160),
    system: z.enum(['claude', 'codex']),
    model: value.optional(),
    effort: value.optional(),
    permission: value.optional()
  })
  .strict()
  .refine(
    (write) =>
      (!write.effort || STUDIO_AGENT_EFFORTS[write.system].includes(write.effort)) &&
      (!write.permission || STUDIO_AGENT_PERMISSIONS[write.system].includes(write.permission)),
    { message: 'studio_agent_settings_invalid' }
  )
export type StudioAgentSettingsWrite = z.infer<typeof StudioAgentSettingsWriteSchema>

/** Other systems keep model and thinking level in the Agent's native session picker. */
export type StudioAgentSessionSettings = {
  model: string | null
  effort: string | null
  models: { value: string; label: string }[]
  efforts: { value: string; label: string }[]
}

export const StudioAgentSessionSettingsWriteSchema = z
  .object({
    agentId: z.string().min(1).max(160),
    model: value.optional(),
    effort: value.optional()
  })
  .strict()
export type StudioAgentSessionSettingsWrite = z.infer<typeof StudioAgentSessionSettingsWriteSchema>
