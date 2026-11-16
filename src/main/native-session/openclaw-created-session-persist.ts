import { normalizeAgentProviderSession } from '../../shared/agent-session-resume'
import { isDurableOpenClawGatewaySessionKey } from '../../shared/openclaw-gateway-session'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { ManagedAgentRoleContextStore } from './managed-agent-role-context'
import type { GlobalSettings } from '../../shared/global-settings-types'

export type OpenClawCreatedSessionRecord = {
  id?: string
  system?: string
  providerSessionLifecycle?: string
  providerSession?: { id?: string; transcriptPath?: string; key?: string }
}

export type OpenClawCreatedSessionStore = ManagedAgentRoleContextStore & {
  getSettings?(): Pick<
    GlobalSettings,
    'disabledNativeSessionAdapters' | 'claudeAiConnectorsDefaultEnabled'
  >
  updateManagedAgentInstance(
    id: unknown,
    value: unknown
  ): { providerSession?: { id: string; transcriptPath?: string } } | null
  flushOrThrow(): void
  getManagedAgentInstances?(): OpenClawCreatedSessionRecord[]
}

export function persistOpenClawCreatedBinding(
  store: OpenClawCreatedSessionStore | null | undefined,
  binding: NativeSessionBinding
): void {
  if (!store) {
    throw new Error('OpenClaw session persist requires a durable session store')
  }
  const managedAgentId = binding.managedAgentId?.trim()
  if (!managedAgentId) {
    throw new Error('OpenClaw session persist requires a managedAgentId')
  }
  if (!isDurableOpenClawGatewaySessionKey(binding.sessionId)) {
    throw new Error('OpenClaw session persist requires a durable Gateway session key')
  }
  const providerSession = normalizeAgentProviderSession({
    key: 'session_id',
    id: binding.sessionId,
    ...(binding.transcriptPath ? { transcriptPath: binding.transcriptPath } : {})
  })
  if (!providerSession) {
    throw new Error('OpenClaw session persist received an invalid Gateway session key')
  }
  const updated = store.updateManagedAgentInstance(managedAgentId, { providerSession })
  if (!updated) {
    throw new Error('OpenClaw session persist failed: managed agent not found')
  }
  store.flushOrThrow()
}
