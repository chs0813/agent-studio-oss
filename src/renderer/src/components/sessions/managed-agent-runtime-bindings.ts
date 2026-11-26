import type { AgentProviderSessionKey } from '../../../../shared/agent-session-resume'
import type { AgentStatusEntry } from '../../../../shared/agent-status-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { toSshExecutionHostId } from '../../../../shared/execution-host'
import { buildBindingFromLiveAgentStatus } from '../../../../shared/studio-session-selectors'
import type { StudioSessionBinding } from '../../../../shared/studio-session-types'
import { managedAgentOwnedSessionIds } from '../../../../shared/managed-agent-session-ownership'

/**
 * A durable native identity does not prove that its execution is still live. Each Agent claims
 * its current session, the ones it renewed away from, and the ones Rooms run for it
 * (`conversations`, keyed `provider:sessionId`), so none of them is listed as another Agent.
 */
export function buildManagedProviderBindings(
  instances: readonly ManagedAgentInstance[],
  executionHostForInstance: (instance: ManagedAgentInstance) => string | null,
  conversations: ReadonlyMap<string, string> = new Map()
): Map<string, StudioSessionBinding> {
  const bindings = new Map<string, StudioSessionBinding>()
  const bind = (
    instance: ManagedAgentInstance,
    host: string,
    sessionId: string,
    key: AgentProviderSessionKey = instance.providerSession?.key ?? 'session_id'
  ) => {
    const bindingKey = `${host}:${instance.system}:${sessionId}`
    if (bindings.has(bindingKey)) {
      return
    }
    bindings.set(bindingKey, {
      bindingId: `managed-native:${instance.id}:${sessionId}`,
      managedAgentId: instance.id,
      nativeSessionRef: { key, value: sessionId },
      runtimeRef: null,
      isStudioOwned: false
    })
  }
  const hosts = new Map(instances.map((instance) => [instance, executionHostForInstance(instance)]))
  // Current sessions first: a renewed or Room session never displaces another Agent's current one.
  for (const instance of instances) {
    const host = hosts.get(instance)
    if (host && instance.providerSession?.id) {
      bind(instance, host, instance.providerSession.id, instance.providerSession.key)
    }
  }
  for (const instance of instances) {
    const host = hosts.get(instance)
    if (host) {
      for (const sessionId of managedAgentOwnedSessionIds(instance).slice(
        instance.providerSession ? 1 : 0
      )) {
        bind(instance, host, sessionId)
      }
    }
  }
  const byId = new Map(instances.map((instance) => [instance.id, instance]))
  for (const [conversation, agentId] of conversations) {
    const instance = byId.get(agentId)
    const host = instance && hosts.get(instance)
    const prefix = instance ? `${instance.system}:` : ''
    if (instance && host && conversation.startsWith(prefix)) {
      bind(instance, host, conversation.slice(prefix.length))
    }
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
