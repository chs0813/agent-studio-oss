import {
  createRoomNativeSession,
  type RoomNativeSessionCreation,
  type CreatedRoomNativeSession
} from './native-chat-room-session-creation'
import { isBoundSessionUnusable } from './native-chat-bound-session-usability'
import { normalizeAgentProviderSession } from '../../shared/agent-session-resume'
import type {
  NativeChatCreateSessionArgs,
  NativeChatCreateSessionResult
} from '../../shared/native-chat-session-contract'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import {
  isDurableOpenClawGatewaySessionKey,
  resolveOpenClawCreateGatewayKey
} from '../../shared/openclaw-gateway-session'
import type {
  OpenClawCreatedSessionRecord,
  OpenClawCreatedSessionStore
} from '../native-session/openclaw-created-session-persist'
import { startNativeSessionOperationSpan } from '../native-session/native-session-diagnostics'
import { studioDiagnosticErrorCode } from '../observability/studio-diagnostic-fields'
import { managedCodexSessionLifecycle } from '../native-session/managed-codex-session-lifecycle'
import { prepareStudioSessionModel } from '../studio-staffing/studio-session-model-policy'

const inflightCreates = new Map<string, Promise<NativeChatCreateSessionResult>>()

type ParsedCreateArgs = NativeChatCreateSessionArgs & {
  agent: string
  managedAgentId: string
  model?: string
}

export function clearNativeChatCreateInflightForTest(): void {
  inflightCreates.clear()
}

export function createNativeChatSession(
  args: unknown,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  store: OpenClawCreatedSessionStore | null | undefined,
  room: RoomNativeSessionCreation
): Promise<CreatedRoomNativeSession>
export function createNativeChatSession(
  args: unknown,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  store: OpenClawCreatedSessionStore | null | undefined,
  selection?: { model: string; replaceSessionId?: string }
): Promise<NativeChatCreateSessionResult>
export async function createNativeChatSession(
  args: unknown,
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  store: OpenClawCreatedSessionStore | null | undefined,
  roomOrSelection?: RoomNativeSessionCreation | { model: string; replaceSessionId?: string }
): Promise<NativeChatCreateSessionResult | CreatedRoomNativeSession> {
  if (roomOrSelection && 'binding' in roomOrSelection) {
    return createRoomNativeSession(adapters, roomOrSelection)
  }
  const selection = roomOrSelection
  const input = parseCreateArgs(args)
  if ('error' in input) {
    return input
  }
  const parsed = { ...input, model: selection?.model }
  const replaceSessionId = selection?.replaceSessionId
  const adapter = adapters.get(parsed.agent)
  if (!adapter?.createSession) {
    return {
      ok: false,
      error: `Native chat create is not implemented for ${parsed.agent}`
    }
  }
  if (!store?.getManagedAgentInstances) {
    return { ok: false, error: 'Native chat session persist requires a durable Agent store' }
  }

  const existing = store
    .getManagedAgentInstances()
    .find((entry) => entry.id === parsed.managedAgentId)
  if (!existing) {
    return { ok: false, error: 'Native chat session persist failed: managed Agent not found' }
  }
  if (existing.system && existing.system !== parsed.agent) {
    return { ok: false, error: 'Native chat create Agent system mismatch' }
  }
  const existingKey = existing.providerSession?.id
  if (replaceSessionId && replaceSessionId !== existingKey) {
    return { ok: false, error: 'native_session_binding_conflict' }
  }
  const replace = Boolean(
    replaceSessionId &&
    (await adapter.inspectExecutionState?.({
      ...toCreateBinding(parsed),
      sessionId: replaceSessionId
    })) === 'exited'
  )
  const lost =
    !!existingKey &&
    !existing.disabled &&
    !parsed.renew &&
    (!!adapter.isSessionLost || !!adapter.isSessionHeldElsewhere)
      ? await isBoundSessionUnusable(adapter, {
          ...toCreateBinding(parsed),
          sessionId: existingKey,
          ...(existing.providerSession?.transcriptPath
            ? { transcriptPath: existing.providerSession.transcriptPath }
            : {})
        })
      : false
  if (
    existingKey &&
    !parsed.renew &&
    !lost &&
    !replace &&
    isUsableExistingSession(parsed.agent, existingKey)
  ) {
    if (
      parsed.agent === 'codex' &&
      existing.providerSessionLifecycle !== 'durable' &&
      !existing.disabled
    ) {
      managedCodexSessionLifecycle.bindStore(store)
      try {
        const sessionId = await managedCodexSessionLifecycle.prepare(parsed.managedAgentId, adapter)
        return successResult(sessionId, existing.providerSession?.transcriptPath)
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
    try {
      await adapter.ensureCreatedSession?.({ ...toCreateBinding(parsed), sessionId: existingKey })
      return successResult(existingKey, existing.providerSession?.transcriptPath)
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }

  if (existing.disabled) {
    return { ok: false, error: 'managed_agent_disabled' }
  }

  const current = inflightCreates.get(parsed.managedAgentId)
  if (current) {
    return current
  }
  const pending = mintCreatedSession(
    adapter,
    parsed,
    {
      getManagedAgentInstances: () => store.getManagedAgentInstances!(),
      updateManagedAgentInstance: (id, value) => store.updateManagedAgentInstance(id, value),
      flushOrThrow: () => store.flushOrThrow()
    },
    replace ? replaceSessionId : undefined
  ).finally(() => {
    if (inflightCreates.get(parsed.managedAgentId) === pending) {
      inflightCreates.delete(parsed.managedAgentId)
    }
  })
  inflightCreates.set(parsed.managedAgentId, pending)
  return pending
}

async function mintCreatedSession(
  adapter: NativeSessionAdapter,
  parsed: ParsedCreateArgs,
  store: OpenClawCreatedSessionStore & {
    getManagedAgentInstances: () => OpenClawCreatedSessionRecord[]
  },
  replaceSessionId?: string
): Promise<NativeChatCreateSessionResult> {
  const createBinding = toCreateBinding(parsed)
  const span = startNativeSessionOperationSpan('create', createBinding)
  try {
    const created = await adapter.createSession!(createBinding)
    const providerSessionId = created.providerSessionId ?? created.runtimeSessionId
    const transcriptPath = created.transcriptPath ?? parsed.transcriptPath
    if (parsed.agent === 'openclaw' && !isDurableOpenClawGatewaySessionKey(providerSessionId)) {
      throw new Error('OpenClaw session persist requires a durable Gateway session key')
    }
    const providerSession = normalizeAgentProviderSession({
      key: 'session_id',
      id: providerSessionId,
      ...(transcriptPath ? { transcriptPath } : {})
    })
    if (!providerSession) {
      throw new Error('Native chat create returned an invalid provider session id')
    }
    const idle =
      !replaceSessionId ||
      (await adapter.inspectExecutionState?.({ ...createBinding, sessionId: replaceSessionId })) ===
        'exited'
    let persisted = store
      .getManagedAgentInstances()
      .find((entry) => entry.id === parsed.managedAgentId)
    if (replaceSessionId && persisted?.providerSession?.id !== replaceSessionId) {
      throw new Error('native_session_binding_conflict')
    }
    if (replaceSessionId && !idle) {
      span.end()
      return successResult(replaceSessionId, persisted?.providerSession?.transcriptPath)
    }
    if (persisted?.providerSession?.id !== providerSessionId) {
      const updated = store.updateManagedAgentInstance(parsed.managedAgentId, {
        providerSession,
        ...(parsed.agent === 'codex' ? { providerSessionLifecycle: 'pending_first_turn' } : {})
      })
      if (!updated) {
        throw new Error('Native chat session persist failed: managed Agent not found')
      }
      store.flushOrThrow()
      persisted = store
        .getManagedAgentInstances()
        .find((entry) => entry.id === parsed.managedAgentId)
    }
    if (persisted?.providerSession?.id !== providerSessionId) {
      throw new Error('Native chat session persist failed verification')
    }
    if (parsed.agent === 'codex' && persisted.providerSessionLifecycle !== 'pending_first_turn') {
      throw new Error('Codex first-turn lifecycle persist failed verification')
    }
    span.setAttribute('provider_session_persisted', true)
    await adapter.ensureCreatedSession?.({ ...createBinding, sessionId: providerSessionId })
    await prepareStudioSessionModel(
      { ...createBinding, sessionId: providerSessionId },
      adapter,
      true
    )
    span.end()
    return successResult(
      providerSessionId,
      transcriptPath ?? persisted.providerSession.transcriptPath
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    span.fail(studioDiagnosticErrorCode(error, 'native_chat_create_failed'))
    return { ok: false, error: message }
  }
}

function parseCreateArgs(args: unknown): { ok: false; error: string } | ParsedCreateArgs {
  if (!args || typeof args !== 'object') {
    return { ok: false, error: 'Native chat create requires a managedAgentId' }
  }
  const record = args as Record<string, unknown>
  const agent = typeof record.agent === 'string' ? record.agent.trim() : ''
  const managedAgentId =
    typeof record.managedAgentId === 'string' ? record.managedAgentId.trim() : ''
  if (!agent) {
    return { ok: false, error: 'Native chat create requires an agent' }
  }
  if (!managedAgentId) {
    return { ok: false, error: 'Native chat session create requires a managedAgentId' }
  }
  return {
    agent,
    managedAgentId,
    ...(optionalText(record.workspaceId) ? { workspaceId: optionalText(record.workspaceId) } : {}),
    ...(optionalText(record.cwd) ? { cwd: optionalText(record.cwd) } : {}),
    ...(optionalText(record.sessionId) ? { sessionId: optionalText(record.sessionId) } : {}),
    ...(optionalText(record.transcriptPath)
      ? { transcriptPath: optionalText(record.transcriptPath) }
      : {}),
    ...(optionalText(record.agentInstanceId)
      ? { agentInstanceId: optionalText(record.agentInstanceId) }
      : {}),
    ...(record.renew === true ? { renew: true } : {})
  }
}

function toCreateBinding(parsed: ParsedCreateArgs): NativeSessionBinding {
  const binding: NativeSessionBinding = {
    agent: parsed.agent,
    sessionId: parsed.sessionId?.trim() ?? '',
    managedAgentId: parsed.managedAgentId,
    ...(parsed.model ? { model: parsed.model } : {}),
    ...(parsed.workspaceId ? { workspaceId: parsed.workspaceId } : {}),
    ...(parsed.cwd ? { cwd: parsed.cwd } : {}),
    ...(parsed.transcriptPath ? { transcriptPath: parsed.transcriptPath } : {}),
    ...(parsed.agentInstanceId ? { agentInstanceId: parsed.agentInstanceId } : {})
  }
  return parsed.agent === 'openclaw'
    ? { ...binding, sessionId: resolveOpenClawCreateGatewayKey(binding) }
    : binding
}

function successResult(
  sessionId: string,
  transcriptPath?: string | null
): NativeChatCreateSessionResult {
  const providerSession = normalizeAgentProviderSession({
    key: 'session_id',
    id: sessionId,
    ...(transcriptPath ? { transcriptPath } : {})
  })
  if (!providerSession) {
    return { ok: false, error: 'Native chat session persist received an invalid provider id' }
  }
  return { ok: true, sessionId, providerSession }
}

function isUsableExistingSession(agent: string, sessionId: string): boolean {
  return agent === 'openclaw' ? isDurableOpenClawGatewaySessionKey(sessionId) : Boolean(sessionId)
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}
