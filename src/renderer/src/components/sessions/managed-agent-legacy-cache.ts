import { normalizeAgentProviderSession } from '../../../../shared/agent-session-resume'
import {
  isManagedAgentSystem,
  isManagedCodexSessionLifecycle,
  isNativeAgentGroupKey,
  type ManagedAgentInstance
} from '../../../../shared/managed-agent-types'
import { isOpenClawAgentId } from '../../../../shared/openclaw-gateway-session'

export const MANAGED_AGENT_LEGACY_STORAGE_KEY = 'orca.managed-agent-registry.v1'

function parseInstance(value: unknown): ManagedAgentInstance | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Every persisted field is validated below before use.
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
    candidate.openClawAgentId !== undefined &&
    (candidate.system !== 'openclaw' || !isOpenClawAgentId(candidate.openClawAgentId))
  ) {
    return null
  }
  return {
    id: candidate.id,
    ...(candidate.disabled !== undefined ? { disabled: candidate.disabled } : {}),
    system: candidate.system,
    displayName: candidate.displayName.trim().slice(0, 80),
    workspaceId: candidate.workspaceId,
    workspacePath: typeof candidate.workspacePath === 'string' ? candidate.workspacePath : null,
    createdAt: candidate.createdAt,
    lastOpenedAt: typeof candidate.lastOpenedAt === 'string' ? candidate.lastOpenedAt : null,
    tabId: typeof candidate.tabId === 'string' ? candidate.tabId : null,
    ...(candidate.nativeGroupKey ? { nativeGroupKey: candidate.nativeGroupKey } : {}),
    ...(candidate.system === 'openclaw' && isOpenClawAgentId(candidate.openClawAgentId)
      ? { openClawAgentId: candidate.openClawAgentId }
      : {}),
    ...(providerSession ? { providerSession } : {}),
    ...(candidate.system === 'codex' &&
    providerSession &&
    isManagedCodexSessionLifecycle(candidate.providerSessionLifecycle)
      ? { providerSessionLifecycle: candidate.providerSessionLifecycle }
      : {})
  }
}

export function readLegacyManagedAgentInstances(): ManagedAgentInstance[] {
  if (typeof window === 'undefined') {
    return []
  }
  try {
    const raw = window.localStorage.getItem(MANAGED_AGENT_LEGACY_STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed
      .map(parseInstance)
      .filter((entry): entry is ManagedAgentInstance => entry !== null)
  } catch {
    return []
  }
}

export function writeLegacyManagedAgentInstances(instances: readonly ManagedAgentInstance[]): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(
      MANAGED_AGENT_LEGACY_STORAGE_KEY,
      JSON.stringify(instances.slice(-500))
    )
    window.dispatchEvent(new Event('orca-managed-agent-registry-changed'))
  } catch {
    // The live UI still works if browser storage is unavailable or full.
  }
}
