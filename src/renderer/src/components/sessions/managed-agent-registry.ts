import {
  agentProviderSessionsEqual,
  type AgentProviderSessionMetadata
} from '../../../../shared/agent-session-resume'
import {
  isManagedAgentSystem,
  type ManagedAgentInstance,
  type ManagedAgentInstanceUpdate
} from '../../../../shared/managed-agent-types'
import type { AgentStatusEntry } from '../../../../shared/agent-status-types'
export {
  buildManagedLiveRuntimeBindings,
  managedAgentIdForStatus
} from './managed-agent-runtime-bindings'
import type { RuntimeSystem } from './types'
import { conversationKey } from '../../../../shared/managed-agent-session-ownership'
import type { ManagedAgentCreateWithProfile } from '../../../../shared/managed-agent-directory-types'
import { assertManagedAgentNameAvailable } from '../../../../shared/managed-agent-name'
import {
  MANAGED_AGENT_LEGACY_STORAGE_KEY,
  readLegacyManagedAgentInstances,
  writeLegacyManagedAgentInstances
} from './managed-agent-legacy-cache'

/**
 * An Orca-managed Agent identity is intentionally separate from provider
 * transcript files. The registry is the durable UI identity; the provider
 * session/process is attached to it when the Agent is opened.
 *
 * Credentials and provider auth are deliberately absent. The launched CLI
 * inherits the existing Orca/Gateway configuration for the selected system.
 */
export type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'

export type ManagedAgentWorkspaceMode = 'current' | 'worktree' | 'department'

let cachedInstances: ManagedAgentInstance[] | null = null

export async function createManagedAgentWithProfile(
  value: ManagedAgentCreateWithProfile
): Promise<ManagedAgentInstance[]> {
  if (!window.api?.managedAgents?.createWithProfile) {
    throw new Error('managed_agent_profile_creation_unavailable')
  }
  const existing = await window.api.managedAgents.list()
  const saved = await window.api.managedAgents.createWithProfile(value)
  return publishManagedAgentInstances([...existing.filter((entry) => entry.id !== saved.id), saved])
}

function publishManagedAgentInstances(
  instances: readonly ManagedAgentInstance[]
): ManagedAgentInstance[] {
  cachedInstances = instances.map((entry) => ({
    ...entry,
    providerSession: entry.providerSession && { ...entry.providerSession }
  }))
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('orca-managed-agent-registry-changed'))
  }
  return cachedInstances
}

/** Renderer cache only. The persisted source of truth is the main process. */
export function readManagedAgentInstances(): ManagedAgentInstance[] {
  return cachedInstances ?? readLegacyManagedAgentInstances()
}

/**
 * One-time import from the former renderer-local registry. Once main returns
 * successfully, localStorage is cleared so there is never a second writer.
 */
export async function hydrateManagedAgentInstances(): Promise<ManagedAgentInstance[]> {
  if (!window.api?.managedAgents) {
    return publishManagedAgentInstances(readLegacyManagedAgentInstances())
  }
  const durable = await window.api.managedAgents.list()
  publishManagedAgentInstances(durable)
  const legacy = readLegacyManagedAgentInstances()
  if (legacy.length > 0) {
    if (!window.api.managedAgents.import) {
      throw new Error('managed_agent_import_unavailable')
    }
    const imported = await window.api.managedAgents.import(legacy)
    window.localStorage.removeItem(MANAGED_AGENT_LEGACY_STORAGE_KEY)
    return publishManagedAgentInstances(imported)
  }
  return durable
}

export async function upsertManagedAgentInstance(
  instance: ManagedAgentInstance
): Promise<ManagedAgentInstance[]> {
  if (!window.api?.managedAgents) {
    assertManagedAgentNameAvailable(readManagedAgentInstances(), instance)
    const next = readManagedAgentInstances().filter((entry) => entry.id !== instance.id)
    next.push(instance)
    writeLegacyManagedAgentInstances(next)
    return publishManagedAgentInstances(next)
  }
  const persisted = await window.api.managedAgents.upsert(instance)
  const next = readManagedAgentInstances().filter((entry) => entry.id !== persisted.id)
  next.push(persisted)
  return publishManagedAgentInstances(next)
}

/** Delete a disabled Agent in the main process, then drop it from every renderer view. */
export async function deleteManagedAgentInstance(id: string): Promise<ManagedAgentInstance[]> {
  const remove = window.api?.managedAgents?.deleteAgent
  if (!remove) {
    throw new Error('managed_agent_delete_unavailable')
  }
  await remove({ agentId: id })
  return publishManagedAgentInstances(
    readManagedAgentInstances().filter((entry) => entry.id !== id)
  )
}

export async function updateManagedAgentInstance(
  id: string,
  updates: Omit<ManagedAgentInstanceUpdate, 'workspaceId' | 'workspacePath'>
): Promise<ManagedAgentInstance[]> {
  if (!window.api?.managedAgents) {
    const existing = readManagedAgentInstances().find((entry) => entry.id === id)
    if (existing) {
      assertManagedAgentNameAvailable(readManagedAgentInstances(), { ...existing, ...updates })
    }
    const next = readManagedAgentInstances().map((entry) =>
      entry.id === id ? { ...entry, ...updates } : entry
    )
    writeLegacyManagedAgentInstances(next)
    return publishManagedAgentInstances(next)
  }
  const persisted = await window.api.managedAgents.update({ id, updates })
  if (!persisted) {
    throw new Error('managed_agent_instance_not_found')
  }
  return publishManagedAgentInstances(
    readManagedAgentInstances().map((entry) => (entry.id === persisted.id ? persisted : entry))
  )
}

/**
 * Find the provider-owned session reported by the Agent hook for one managed
 * tab. A tab id is only a local attachment hint; the provider session is the
 * durable resume identity we are allowed to persist.
 */
export function providerSessionForManagedAgentState(
  instance: Pick<ManagedAgentInstance, 'system' | 'tabId'>,
  statuses: Readonly<Record<string, AgentStatusEntry>>
): AgentProviderSessionMetadata | null {
  if (!instance.tabId) {
    return null
  }
  return (
    Object.values(statuses)
      .filter(
        (status) =>
          status.agentType === instance.system &&
          Boolean(status.providerSession) &&
          (status.tabId === instance.tabId || status.paneKey.startsWith(`${instance.tabId}:`))
      )
      .sort((left, right) => right.updatedAt - left.updatedAt)
      .map((status) => status.providerSession)
      .find((session): session is AgentProviderSessionMetadata => session !== undefined) ?? null
  )
}

export function bindManagedAgentProviderSession(
  instance: Pick<ManagedAgentInstance, 'id' | 'system' | 'tabId'>,
  providerSession: AgentProviderSessionMetadata,
  bind: (args: {
    tabId: string
    agent: ManagedAgentInstance['system']
    managedAgentId: string
    providerSession: AgentProviderSessionMetadata
  }) => void
): void {
  if (!instance.tabId) {
    return
  }
  bind({
    tabId: instance.tabId,
    agent: instance.system,
    managedAgentId: instance.id,
    providerSession
  })
}

/**
 * Resolve a scanned provider session to its durable Studio Agent identity: the Agent's current
 * session, one it renewed away from, or one a Room runs for it (`conversations`, from
 * `roomV2.listConversationOwners`).
 */
export function managedAgentIdForProviderSession(
  instances: readonly ManagedAgentInstance[],
  system: string,
  providerSession: Pick<AgentProviderSessionMetadata, 'id' | 'transcriptPath'>,
  owner: {
    executionHostId: string
    executionHostForInstance: (instance: ManagedAgentInstance) => string | null
  } = { executionHostId: 'local', executionHostForInstance: () => 'local' },
  conversations?: ReadonlyMap<string, string>
): string | undefined {
  const candidates = instances.filter(
    (instance) =>
      instance.system === system &&
      owner.executionHostForInstance(instance) === owner.executionHostId
  )
  const current = candidates.find(
    (instance) =>
      instance.providerSession &&
      (instance.providerSession.id === providerSession.id ||
        (instance.providerSession.transcriptPath !== undefined &&
          instance.providerSession.transcriptPath === providerSession.transcriptPath))
  )
  if (current) {
    return current.id
  }
  const renewed = candidates.filter((instance) =>
    instance.retiredProviderSessionIds?.includes(providerSession.id)
  )
  if (renewed.length === 1) {
    return renewed[0]!.id
  }
  const roomOwner = conversations?.get(conversationKey(system, providerSession.id))
  return roomOwner ? candidates.find((instance) => instance.id === roomOwner)?.id : undefined
}

export function managedAgentProviderSessionChanged(
  current: AgentProviderSessionMetadata | undefined,
  next: AgentProviderSessionMetadata | null
): boolean {
  return !agentProviderSessionsEqual('managed-agent', current, next ?? undefined)
}

export function createManagedAgentInstance(args: {
  id?: string
  system: RuntimeSystem
  displayName: string
  workspaceId: string
  workspacePath: string | null
  codexSandboxMode?: ManagedAgentInstance['codexSandboxMode']
}): ManagedAgentInstance {
  if (!isManagedAgentSystem(args.system)) {
    throw new Error('WorkBuddy managed Agent creation is not connected yet')
  }
  const displayName = args.displayName.trim().slice(0, 80)
  if (
    args.codexSandboxMode !== undefined &&
    (args.system !== 'codex' || args.codexSandboxMode !== 'read-only')
  ) {
    throw new Error('invalid_managed_agent_native_policy')
  }
  if (!displayName) {
    throw new Error('智能体名称不能为空')
  }
  return {
    id: args.id ?? `managed-agent-${crypto.randomUUID()}`,
    system: args.system,
    displayName,
    workspaceId: args.workspaceId,
    workspacePath: args.workspacePath,
    createdAt: new Date().toISOString(),
    lastOpenedAt: null,
    tabId: null,
    ...(args.codexSandboxMode ? { codexSandboxMode: args.codexSandboxMode } : {})
  }
}

/**
 * Create a collision-resistant, git-safe name for an Agent-owned worktree.
 *
 * The display name remains the user-facing identity; this value is only the
 * Orca worktree/branch name. Keeping the two separate avoids leaking branch
 * naming rules into the Agent registry while still making a failed create
 * transaction retryable without creating a second Agent identity.
 */
export function managedAgentWorktreeName(displayName: string, now = Date.now()): string {
  const slug = displayName
    .trim()
    .normalize('NFKD')
    .toLocaleLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 48)

  return `agent-${slug || 'workspace'}-${now.toString(36)}`
}

export function suggestManagedAgentName(roleName: string | undefined, systemLabel: string): string {
  return roleName ? `${roleName.split(' · ')[0]} · ${systemLabel}` : ''
}

export function effectiveManagedAgentWorkspaceMode(
  selected: ManagedAgentWorkspaceMode | null,
  supported: boolean
): ManagedAgentWorkspaceMode {
  return selected && (selected !== 'department' || supported)
    ? selected
    : supported
      ? 'department'
      : 'current'
}
