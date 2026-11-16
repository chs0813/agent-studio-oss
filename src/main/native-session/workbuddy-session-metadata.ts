import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionOwner } from './native-session-owner'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'
import type { WorkBuddyAcpBridge } from './workbuddy-acp-bridge'
import type { WorkBuddyAcpOptions } from './workbuddy-acp-transport'
import type { WorkBuddyDesktopSession } from './workbuddy-desktop-sessions'

export function readWorkBuddyRuntimeFacts(
  sessionId: string,
  session: WorkBuddyDesktopSession | null | undefined
): NativeSessionRuntimeFacts | null {
  if (!session) {
    return null
  }
  if (session.sessionId !== sessionId) {
    throw new Error('native_session_binding_conflict')
  }
  return {
    sessionId,
    source: 'session.summary',
    observedAt: new Date().toISOString(),
    model: session.model,
    modelProvider: null,
    approvalPolicy: session.permissionMode,
    sandbox: null
  }
}

export async function readWorkBuddySourceSettings(
  binding: NativeSessionBinding,
  readDesktopSession: ((sessionId: string) => WorkBuddyDesktopSession | null) | undefined,
  sourceBinding: NativeSessionBinding | undefined,
  getBridge: (binding: NativeSessionBinding) => Promise<WorkBuddyAcpBridge>
) {
  const sourceSessionId = binding.sourceSessionId
  if (!sourceSessionId || sourceSessionId === binding.sessionId) {
    throw new Error('workbuddy_source_session_invalid')
  }
  const original = readDesktopSession?.(sourceSessionId)
  if (original) {
    if (original.deletedAtMs !== null) {
      throw new Error('workbuddy_source_session_unavailable')
    }
    if (!sourceBinding) {
      return original
    }
  }
  const source = await getBridge({
    ...binding,
    cwd: sourceBinding?.cwd ?? original?.cwd ?? binding.cwd,
    sessionId: sourceSessionId,
    sourceSessionId: sourceBinding?.sourceSessionId,
    model: undefined,
    effort: undefined
  })
  await source.resume()
  const options = source.controls.read().options
  const selected = (id: string) => {
    const option = options.find((entry) => entry.id === id)
    return option?.kind.type === 'select' ? (option.kind.currentValue ?? null) : null
  }
  return {
    ...original,
    model: selected('model'),
    effort: selected('thought_level'),
    permissionMode: selected('mode')
  }
}

export async function readWorkBuddyBridgeSettings(
  binding: NativeSessionBinding,
  options: WorkBuddyAcpOptions & {
    readDesktopSession?: (sessionId: string) => WorkBuddyDesktopSession | null
  },
  recovered: ReturnType<WorkBuddyAcpBridge['controls']['read']>['options'] | undefined,
  bridges: ReadonlyMap<string, WorkBuddyAcpBridge>,
  getBridge: (binding: NativeSessionBinding) => Promise<WorkBuddyAcpBridge>
) {
  const indexedChild = binding.sourceSessionId
    ? options.readDesktopSession?.(binding.sessionId)
    : null
  const childModel =
    indexedChild?.sessionId === binding.sessionId && indexedChild.deletedAtMs === null
      ? indexedChild.model
      : undefined
  const seed = binding.sourceSessionId
    ? await readWorkBuddySourceSettings(
        binding,
        options.readDesktopSession,
        bridges.get(binding.sourceSessionId)?.binding,
        getBridge
      )
    : null
  const desktopSession = binding.sourceSessionId
    ? undefined
    : (options.readDesktopSession?.(binding.sessionId) ?? options.desktopSession)
  const model = recovered?.find((option) => option.id === 'model')?.kind.currentValue
  const effort = recovered?.find((option) => option.id === 'thought_level')?.kind.currentValue
  const originalBinding = {
    ...binding,
    model:
      typeof model === 'string'
        ? model
        : (binding.model ?? childModel ?? seed?.model ?? desktopSession?.model),
    effort:
      typeof effort === 'string'
        ? effort
        : (binding.effort ?? seed?.effort ?? desktopSession?.effort)
  }
  return {
    binding: originalBinding,
    desktopSession,
    launchSettings: seed ?? options.launchSettings
  }
}

export function readWorkBuddyNativeOwner(
  binding: NativeSessionBinding,
  home: string | undefined
): NativeSessionOwner | null {
  return binding.agent === 'workbuddy' && home
    ? { provider: 'workbuddy', home, profile: null }
    : null
}

export async function setWorkBuddySessionControl(
  bridge: WorkBuddyAcpBridge,
  id: string,
  value: SessionOptionValue,
  options: {
    persistModelSelection?: (binding: NativeSessionBinding, model: string) => Promise<void>
  }
) {
  await bridge.resume()
  const snapshot = await bridge.controls.set(id, value)
  if (id === 'model' && options.persistModelSelection) {
    const selected = snapshot.options.find((option) => option.id === 'model')
    if (
      selected?.kind.type !== 'select' ||
      typeof selected.kind.currentValue !== 'string' ||
      selected.valueSource !== 'reported'
    ) {
      throw new Error('workbuddy_model_selection_unreported')
    }
    await options.persistModelSelection(bridge.binding, selected.kind.currentValue)
  }
  return snapshot
}

export async function workBuddySessionCommandInput(
  bridge: WorkBuddyAcpBridge,
  command: string,
  argument?: string
): Promise<string> {
  await bridge.resume()
  if (!bridge.controls.read().commands.some((entry) => entry.name === command)) {
    throw new Error('native_session_command_unsupported')
  }
  return `/${command}${argument ? ` ${argument}` : ''}`
}
