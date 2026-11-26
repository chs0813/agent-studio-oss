import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { normalizeAgentProviderSession } from '../../shared/agent-session-resume'
import { isManagedCodexSessionLifecycle } from '../../shared/managed-agent-types'

export type ManagedCodexSessionStore = {
  getManagedAgentInstances?(): unknown[]
  updateManagedAgentInstance(id: unknown, value: unknown): unknown
  flushOrThrow(): void
}

type CodexSessionRecord = {
  id: string
  sessionId: string
  workspaceId?: string
  cwd: string | null
  transcriptPath: string | null
  lifecycle: 'pending_first_turn' | 'dispatching' | 'durable' | null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readRecord(store: ManagedCodexSessionStore, agentId: string): CodexSessionRecord | null {
  const value = store
    .getManagedAgentInstances?.()
    .find((entry) => isRecord(entry) && entry.id === agentId)
  if (!isRecord(value) || value.system !== 'codex') {
    return null
  }
  const providerSession = normalizeAgentProviderSession(value.providerSession)
  if (!providerSession) {
    return null
  }
  return {
    id: agentId,
    sessionId: providerSession.id,
    workspaceId: typeof value.workspaceId === 'string' ? value.workspaceId : undefined,
    cwd: typeof value.workspacePath === 'string' ? value.workspacePath : null,
    transcriptPath: providerSession.transcriptPath ?? null,
    lifecycle: isManagedCodexSessionLifecycle(value.providerSessionLifecycle)
      ? value.providerSessionLifecycle
      : null
  }
}

function missingRollout(error: unknown, sessionId: string): boolean {
  const message = `no rollout found for thread id ${sessionId}`
  return (
    error instanceof Error &&
    (error.message === message ||
      error.message === `codex app-server thread/resume failed: ${message}`)
  )
}

/** Ignores the missing-rollout failure of a thread that has not run its first turn yet. */
export async function tolerateCodexMissingRollout(
  task: Promise<unknown>,
  sessionId: string
): Promise<void> {
  await task.catch((error: unknown) => {
    if (!missingRollout(error, sessionId)) {
      throw error
    }
  })
}

/** A provider thread id is not durable until a first turn is admitted. */
export class ManagedCodexSessionLifecycle {
  private store: ManagedCodexSessionStore | null = null
  private readonly pending = new Map<string, Promise<string>>()

  bindStore(store: ManagedCodexSessionStore | null): void {
    if (this.store === store) {
      return
    }
    this.store = store
    this.pending.clear()
  }

  async prepare(agentId: string, adapter: NativeSessionAdapter): Promise<string> {
    const current = this.pending.get(agentId)
    if (current) {
      return current
    }
    const task = this.prepareOne(agentId, adapter).finally(() => {
      if (this.pending.get(agentId) === task) {
        this.pending.delete(agentId)
      }
    })
    this.pending.set(agentId, task)
    return task
  }

  beforeTurnStart(binding: NativeSessionBinding): void {
    const store = this.store
    if (!store || binding.agent !== 'codex' || !binding.managedAgentId) {
      return
    }
    const record = readRecord(store, binding.managedAgentId)
    if (
      record?.sessionId !== binding.sessionId ||
      (record.lifecycle !== 'pending_first_turn' && record.lifecycle !== null)
    ) {
      return
    }
    store.updateManagedAgentInstance(record.id, { providerSessionLifecycle: 'dispatching' })
    store.flushOrThrow()
    if (readRecord(store, record.id)?.lifecycle !== 'dispatching') {
      throw new Error('managed_codex_session_dispatch_not_durable')
    }
  }

  afterTurnAccepted(binding: NativeSessionBinding): void {
    const store = this.store
    if (!store || binding.agent !== 'codex' || !binding.managedAgentId) {
      return
    }
    const record = readRecord(store, binding.managedAgentId)
    if (record?.sessionId !== binding.sessionId || record.lifecycle !== 'dispatching') {
      return
    }
    store.updateManagedAgentInstance(record.id, { providerSessionLifecycle: 'durable' })
    store.flushOrThrow()
  }

  private async prepareOne(agentId: string, adapter: NativeSessionAdapter): Promise<string> {
    const store = this.store
    if (!store) {
      throw new Error('managed_codex_session_store_unavailable')
    }
    const record = readRecord(store, agentId)
    if (!record) {
      throw new Error('managed_codex_session_not_found')
    }
    if (record.lifecycle === 'durable') {
      return record.sessionId
    }
    const binding: NativeSessionBinding = {
      agent: 'codex',
      sessionId: record.sessionId,
      managedAgentId: agentId,
      ...(record.workspaceId ? { workspaceId: record.workspaceId } : {}),
      ...(record.cwd ? { cwd: record.cwd } : {})
    }
    try {
      await adapter.resume(binding)
      return record.sessionId
    } catch (error) {
      if (!missingRollout(error, record.sessionId)) {
        throw error
      }
      if (record.lifecycle === 'dispatching') {
        throw new Error('managed_codex_first_turn_unconfirmed', { cause: error })
      }
      if (record.lifecycle === null && record.transcriptPath) {
        throw new Error('managed_codex_legacy_history_unconfirmed', { cause: error })
      }
    }
    if (!adapter.createSession) {
      throw new Error('managed_codex_session_create_unavailable')
    }
    const latest = readRecord(store, agentId)
    if (latest?.sessionId !== record.sessionId || latest.lifecycle !== record.lifecycle) {
      throw new Error('managed_codex_session_changed_during_recovery')
    }
    if (record.lifecycle === null) {
      store.updateManagedAgentInstance(agentId, { providerSessionLifecycle: 'pending_first_turn' })
      store.flushOrThrow()
    }
    const created = await adapter.createSession({ ...binding, sessionId: '' })
    const sessionId = created.providerSessionId ?? created.runtimeSessionId
    const providerSession = normalizeAgentProviderSession({ key: 'session_id', id: sessionId })
    if (!providerSession) {
      throw new Error('managed_codex_session_identity_missing')
    }
    const stillCurrent = readRecord(store, agentId)
    if (
      stillCurrent?.sessionId !== record.sessionId ||
      stillCurrent.lifecycle !== 'pending_first_turn'
    ) {
      throw new Error('managed_codex_session_changed_during_recovery')
    }
    store.updateManagedAgentInstance(agentId, {
      providerSession,
      providerSessionLifecycle: 'pending_first_turn'
    })
    store.flushOrThrow()
    if (readRecord(store, agentId)?.sessionId !== sessionId) {
      throw new Error('managed_codex_session_rebind_not_durable')
    }
    return sessionId
  }
}

export const managedCodexSessionLifecycle = new ManagedCodexSessionLifecycle()
