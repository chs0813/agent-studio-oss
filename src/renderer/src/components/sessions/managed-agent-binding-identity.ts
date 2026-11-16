import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'

/**
 * Providers whose managed identity can swap an adopted original thread for a new one
 * (WorkBuddy missing-workspace recovery, OpenClaw session create/persist). Naming an original
 * Agent must never replace its session, so these keep the original binding without the id.
 */
const IDENTITY_REPLACING_SYSTEMS: ReadonlySet<string> = new Set(['workbuddy', 'openclaw'])

/**
 * The managed Agent id a chat/tab binding carries for this instance. Why: model, thinking level,
 * permission mode, Codex controls and the role context all key on `binding.managedAgentId`, so an
 * adopted native Agent (`nativeGroupKey`) without it ran on whatever the session was started with
 * and ignored its Agent settings.
 */
export function bindingManagedAgentId(
  instance: Pick<ManagedAgentInstance, 'id' | 'system' | 'nativeGroupKey'>
): { managedAgentId: string } | Record<string, never> {
  if (instance.nativeGroupKey && IDENTITY_REPLACING_SYSTEMS.has(instance.system)) {
    return {}
  }
  return { managedAgentId: instance.id }
}
