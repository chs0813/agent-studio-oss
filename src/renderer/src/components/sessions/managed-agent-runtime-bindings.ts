import type { AgentStatusEntry } from '../../../../shared/agent-status-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { toSshExecutionHostId } from '../../../../shared/execution-host'
import { buildBindingFromLiveAgentStatus } from '../../../../shared/studio-session-selectors'
import type { StudioSessionBinding } from '../../../../shared/studio-session-types'

/** A durable native identity does not prove that its execution is still live. */
export function buildManagedProviderBindings(
  instances: readonly ManagedAgentInstance[],
  executionHostForInstance: (instance: ManagedAgentInstance) => string | null
): Map<string, StudioSessionBinding> {
  const bindings = new Map<string, StudioSessionBinding>()
  for (const instance of instances) {
    const session = instance.providerSession
    const host = executionHostForInstance(instance)
    if (!session?.id || !host) {
      continue
    }
    bindings.set(`${host}:${instance.system}:${session.id}`, {
      bindingId: `managed-native:${instance.id}:${session.id}`,
      managedAgentId: instance.id,
      nativeSessionRef: { key: session.key, value: session.id },
      runtimeRef: null,
      isStudioOwned: false
    })
  }
  return bindings
}

/**
 * Resolve a live hook/status entry to the Studio-owned Agent that owns its
 * terminal. The tab id is preferred; the pane prefix keeps the association
 * working for status payloads that only carry a pane key.
 */
export function managedAgentIdForStatus(
  instances: readonly ManagedAgentInstance[],
  status: Pick<AgentStatusEntry, 'agentType' | 'tabId' | 'paneKey'>
): string | undefined {
  return instances.find(
    (instance) =>
      instance.system === status.agentType &&
      Boolean(
        instance.tabId &&
        (status.tabId === instance.tabId || status.paneKey.startsWith(`${instance.tabId}:`))
      )
  )?.id
}

/** Build the runtime binding index used by the unified session projection. */
export function buildManagedLiveRuntimeBindings(
  statuses: readonly AgentStatusEntry[],
  instances: readonly ManagedAgentInstance[],
  executionHostForStatus?: (status: AgentStatusEntry) => string | null
): Map<string, StudioSessionBinding> {
  const bindings = new Map<string, StudioSessionBinding>()
  for (const status of statuses) {
    const providerSession = status.providerSession
    const agent = status.agentType?.trim()
    const binding = buildBindingFromLiveAgentStatus(status, {
      managedAgentId: managedAgentIdForStatus(instances, status)
    })
    if (binding && providerSession?.id && agent) {
      const host = executionHostForStatus
        ? executionHostForStatus(status)
        : status.connectionId
          ? toSshExecutionHostId(status.connectionId)
          : 'local'
      if (host) {
        bindings.set(`${host}:${agent}:${providerSession.id}`, binding)
      }
    }
  }
  return bindings
}
