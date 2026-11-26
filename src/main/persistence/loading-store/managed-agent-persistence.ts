import type { PersistedState } from '../../../shared/persisted-state-types'
import {
  isManagedAgentSystem,
  isManagedCodexSessionLifecycle,
  isNativeAgentGroupKey,
  type ManagedAgentInstance,
  type ManagedAgentInstanceUpdate
} from '../../../shared/managed-agent-types'
import { normalizeAgentProviderSession } from '../../../shared/agent-session-resume'
import { isOpenClawAgentId } from '../../../shared/openclaw-gateway-session'
import { assertManagedAgentNameAvailable } from '../../../shared/managed-agent-name'
import {
  retiredSessionsAfterUpdate,
  retiredSessionsField
} from '../../../shared/managed-agent-retired-sessions'

type ManagedAgentPersistenceCallbacks = { scheduleSave: () => void; flushOrThrow: () => void }

function normalizeManagedAgentInstance(value: unknown): ManagedAgentInstance | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const candidate = value as Partial<ManagedAgentInstance>
  if (
    typeof candidate.id !== 'string' ||
    !candidate.id ||
    !isManagedAgentSystem(candidate.system) ||
    typeof candidate.displayName !== 'string' ||
    !candidate.displayName.trim() ||
    typeof candidate.workspaceId !== 'string' ||
    typeof candidate.createdAt !== 'string'
  ) {
    return null
  }
  if (candidate.disabled !== undefined && typeof candidate.disabled !== 'boolean') {
    return null
  }
  const providerSession = normalizeAgentProviderSession(candidate.providerSession)
  if (candidate.nativeGroupKey !== undefined && !isNativeAgentGroupKey(candidate.nativeGroupKey)) {
    return null
  }
  if (
    candidate.codexSandboxMode !== undefined &&
    (candidate.system !== 'codex' || candidate.codexSandboxMode !== 'read-only')
  ) {
    return null
  }
  if (
    candidate.openClawAgentId !== undefined &&
    (candidate.system !== 'openclaw' || !isOpenClawAgentId(candidate.openClawAgentId))
  ) {
    return null
  }
  return {
    id: candidate.id.slice(0, 160),
    ...(candidate.disabled !== undefined ? { disabled: candidate.disabled } : {}),
    system: candidate.system,
    displayName: candidate.displayName.trim().slice(0, 80),
    workspaceId: candidate.workspaceId.slice(0, 160),
    workspacePath: typeof candidate.workspacePath === 'string' ? candidate.workspacePath : null,
    createdAt: candidate.createdAt,
    lastOpenedAt: typeof candidate.lastOpenedAt === 'string' ? candidate.lastOpenedAt : null,
    tabId: typeof candidate.tabId === 'string' ? candidate.tabId.slice(0, 160) : null,
    ...(candidate.nativeGroupKey ? { nativeGroupKey: candidate.nativeGroupKey } : {}),
    ...(candidate.codexSandboxMode ? { codexSandboxMode: candidate.codexSandboxMode } : {}),
    ...(candidate.system === 'openclaw' && isOpenClawAgentId(candidate.openClawAgentId)
      ? { openClawAgentId: candidate.openClawAgentId }
      : {}),
    ...(providerSession ? { providerSession } : {}),
    ...retiredSessionsField(candidate.retiredProviderSessionIds),
    ...(candidate.system === 'codex' &&
    providerSession &&
    isManagedCodexSessionLifecycle(candidate.providerSessionLifecycle)
      ? { providerSessionLifecycle: candidate.providerSessionLifecycle }
      : {})
  }
}

function normalizeManagedAgentInstanceUpdate(value: unknown): ManagedAgentInstanceUpdate | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const candidate = value as Record<string, unknown>
  const allowed = new Set([
    'displayName',
    'disabled',
    'lastOpenedAt',
    'tabId',
    'workspaceId',
    'workspacePath',
    'providerSession',
    'providerSessionLifecycle'
  ])
  if (Object.keys(candidate).some((key) => !allowed.has(key))) {
    return null
  }
  const update: ManagedAgentInstanceUpdate = {}
  if ('disabled' in candidate) {
    if (typeof candidate.disabled !== 'boolean') {
      return null
    }
    update.disabled = candidate.disabled
  }
  if ('displayName' in candidate) {
    if (
      typeof candidate.displayName !== 'string' ||
      !candidate.displayName.trim() ||
      candidate.displayName.trim().length > 80
    ) {
      return null
    }
    update.displayName = candidate.displayName.trim()
  }
  if ('lastOpenedAt' in candidate) {
    if (candidate.lastOpenedAt !== null && typeof candidate.lastOpenedAt !== 'string') {
      return null
    }
    update.lastOpenedAt = candidate.lastOpenedAt as string | null
  }
  if ('tabId' in candidate) {
    if (candidate.tabId !== null && typeof candidate.tabId !== 'string') {
      return null
    }
    update.tabId = typeof candidate.tabId === 'string' ? candidate.tabId.slice(0, 160) : null
  }
  if ('workspaceId' in candidate) {
    if (typeof candidate.workspaceId !== 'string') {
      return null
    }
    update.workspaceId = candidate.workspaceId.slice(0, 160)
  }
  if ('workspacePath' in candidate) {
    if (candidate.workspacePath !== null && typeof candidate.workspacePath !== 'string') {
      return null
    }
    update.workspacePath = candidate.workspacePath as string | null
  }
  if ('providerSession' in candidate) {
    const providerSession = normalizeAgentProviderSession(candidate.providerSession)
    if (candidate.providerSession != null && !providerSession) {
      return null
    }
    update.providerSession = providerSession ?? undefined
  }
  if ('providerSessionLifecycle' in candidate) {
    if (!isManagedCodexSessionLifecycle(candidate.providerSessionLifecycle)) {
      return null
    }
    update.providerSessionLifecycle = candidate.providerSessionLifecycle
  }
  return update
}

export class ManagedAgentPersistence {
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly state: PersistedState,
    private readonly callbacks: ManagedAgentPersistenceCallbacks
  ) {}

  getInstances(): ManagedAgentInstance[] {
    return (this.state.managedAgentInstances ?? [])
      .map(normalizeManagedAgentInstance)
      .filter((entry): entry is ManagedAgentInstance => entry !== null)
      .slice(-500)
  }

  upsert(value: unknown): ManagedAgentInstance {
    const prepared = this.prepareUpsert(value)
    this.commitInstances(prepared.instances)
    return prepared.instance
  }

  prepareUpsert(value: unknown): {
    instance: ManagedAgentInstance
    instances: ManagedAgentInstance[]
  } {
    const instance = normalizeManagedAgentInstance(value)
    if (!instance) {
      throw new Error('invalid_managed_agent_instance')
    }
    const current = this.getInstances()
    const existing = current.find((entry) => entry.id === instance.id)
    if (existing && existing.codexSandboxMode !== instance.codexSandboxMode) {
      throw new Error('managed_agent_native_policy_fixed_at_creation')
    }
    // Discovery metadata cannot undo lifecycle edits or an owner-committed default workspace.
    if (existing) {
      instance.workspaceId = existing.workspaceId
      instance.workspacePath = existing.workspacePath
      if (existing.disabled === undefined) {
        delete instance.disabled
      } else {
        instance.disabled = existing.disabled
      }
    }
    this.assertWriteName(value, current, instance)
    if (current.length >= 500 && !current.some((entry) => entry.id === instance.id)) {
      throw new Error('managed_agent_registry_full')
    }
    return {
      instance,
      instances: [...current.filter((entry) => entry.id !== instance.id), instance]
    }
  }

  importInstances(value: unknown): ManagedAgentInstance[] {
    if (!Array.isArray(value) || value.length > 500) {
      throw new Error('invalid_managed_agent_import')
    }
    const next = this.getInstances()
    const imported = new Map<string, ManagedAgentInstance>()
    for (const raw of value) {
      const instance = normalizeManagedAgentInstance(raw)
      if (!instance) {
        throw new Error('invalid_managed_agent_instance')
      }
      const repeated = imported.get(instance.id)
      if (repeated && JSON.stringify(repeated) !== JSON.stringify(instance)) {
        throw new Error('managed_agent_import_identity_conflict')
      }
      imported.set(instance.id, instance)
      const existing = next.find((entry) => entry.id === instance.id)
      if (existing) {
        if (existing.system !== instance.system || existing.createdAt !== instance.createdAt) {
          throw new Error('managed_agent_import_identity_conflict')
        }
        continue
      }
      this.assertWriteName(raw, next, instance)
      next.push(instance)
    }
    if (next.length > 500) {
      throw new Error('managed_agent_registry_full')
    }
    this.commitInstances(next)
    return this.getInstances()
  }

  private commitInstances(instances: ManagedAgentInstance[]): void {
    const previous = this.state.managedAgentInstances
    this.state.managedAgentInstances = instances
    try {
      this.callbacks.scheduleSave()
      this.callbacks.flushOrThrow()
    } catch (error) {
      this.state.managedAgentInstances = previous
      throw error
    }
    for (const listener of this.listeners) {
      listener()
    }
  }

  /** Every committed change to the Agent list, whichever process path made it. */
  onChanged(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private assertWriteName(
    value: unknown,
    current: ManagedAgentInstance[],
    instance: ManagedAgentInstance
  ): void {
    if (
      value &&
      typeof value === 'object' &&
      'displayName' in value &&
      typeof value.displayName === 'string' &&
      value.displayName.trim().length > 80
    ) {
      throw new Error('invalid_managed_agent_name')
    }
    assertManagedAgentNameAvailable(current, instance)
  }

  update(id: unknown, value: unknown): ManagedAgentInstance | null {
    if (typeof id !== 'string' || !id) {
      throw new Error('invalid_managed_agent_id')
    }
    const updates = normalizeManagedAgentInstanceUpdate(value)
    if (!updates) {
      throw new Error('invalid_managed_agent_update')
    }
    const current = this.getInstances()
    const index = current.findIndex((entry) => entry.id === id)
    if (index === -1) {
      return null
    }
    const previous = current[index]
    const next = normalizeManagedAgentInstance({
      ...previous,
      ...updates,
      ...retiredSessionsAfterUpdate(previous, updates)
    })
    if (!next) {
      throw new Error('invalid_managed_agent_update')
    }
    assertManagedAgentNameAvailable(current, next)
    current[index] = next
    this.commitInstances(current)
    return next
  }
}
