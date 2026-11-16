import { ManagedAgentProfileWriteSchema } from '../../shared/managed-agent-directory-types'
import type { ModelTier } from '../../shared/studio-model-tiers'

type Listener = (agentId: string, tier: ModelTier | null) => void
const listeners = new Set<Listener>()

/**
 * Tier writes made through the operator's settings (the profile editor) are as legitimate as
 * staffing writes; the read-back owner listens so they become the new expectation, not drift.
 */
export function onStudioTierWritten(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Call after a profile write succeeded; a cleared tier (null) clears the expectation. */
export function signalStudioProfileWrite(value: unknown): void {
  const parsed = ManagedAgentProfileWriteSchema.safeParse(value)
  if (!parsed.success || parsed.data.modelTier === undefined) {
    return
  }
  for (const listener of listeners) {
    listener(parsed.data.agentId, parsed.data.modelTier)
  }
}
