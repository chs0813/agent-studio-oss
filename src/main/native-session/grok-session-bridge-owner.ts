import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { GrokAcpBridge } from './grok-acp-bridge'
import type { GrokAcpOptions } from './grok-acp-support'
import type { GrokAcpProcessControls } from './grok-acp-process-controls'
import { normalizeGrokSessionModel, resolveGrokSessionModel } from './grok-session-cwd'

type GrokSessionBridgeHost = {
  options: GrokAcpOptions
  bridges: Map<string, GrokAcpBridge>
  opening: Map<string, Promise<GrokAcpBridge>>
  sessionModels: Map<string, string | null>
  toolSets: Map<string, NativeSessionToolSet>
  efforts: GrokAcpProcessControls
  isClosing: () => boolean
  rememberTools: (binding: NativeSessionBinding, tools?: NativeSessionToolSet) => void
  emit: (event: NativeSessionEvent) => void
}

/** Operates the adapter's original maps; retain the previous process owner until stdio actually closes. */
export async function acquireGrokSessionBridge(
  host: GrokSessionBridgeHost,
  binding: NativeSessionBinding,
  changing = false,
  additional?: StudioMcpResolvedServer[],
  beforeMutation?: () => void
): Promise<GrokAcpBridge> {
  if (host.isClosing()) {
    throw new Error('native_session_busy')
  }
  const pending = host.opening.get(binding.sessionId)
  if (pending) {
    await pending
    return acquireGrokSessionBridge(host, binding, changing, additional, beforeMutation)
  }
  if (!changing && host.efforts.isChanging(binding.sessionId)) {
    throw new Error('native_session_busy')
  }
  const requestedBinding = host.efforts.effectiveBinding(binding)
  const persisted = (host.options.resolveSessionModel ?? resolveGrokSessionModel)(binding.sessionId)
  if (!host.sessionModels.has(binding.sessionId) && !persisted) {
    throw new Error('grok_model_binding_unverifiable')
  }
  // A tier choice is intent; the provider's session model determines this turn's process.
  const model = normalizeGrokSessionModel(
    host.efforts.sessionModel(binding.sessionId) ??
      persisted ??
      host.sessionModels.get(binding.sessionId)
  )
  const effectiveBinding = {
    ...requestedBinding,
    model:
      normalizeGrokSessionModel(requestedBinding.model) === model ? requestedBinding.model : model
  }
  if (!host.toolSets.has(binding.sessionId)) {
    host.rememberTools(binding, host.options.resolveTools?.(binding))
  }
  const tools = host.toolSets.get(binding.sessionId)
  const existing = host.bridges.get(binding.sessionId)
  if (
    existing &&
    !existing.isQuarantined() &&
    existing.accepts(effectiveBinding, tools) &&
    (additional === undefined || existing.servesMcp(additional))
  ) {
    return existing
  }
  // A command still running after its turn keeps this process, so the send goes to it; the
  // changed binding applies once it is idle. Only a turn in flight refuses the send.
  if (existing?.hasBackgroundWork()) {
    return existing
  }
  if (existing?.isBusy()) {
    throw new Error('native_session_busy')
  }
  beforeMutation?.()
  const opening = (async () => {
    await existing?.close()
    if (host.isClosing()) {
      throw new Error('native_session_busy')
    }
    const bridge = new GrokAcpBridge(
      effectiveBinding,
      {
        ...host.options,
        permissionMode:
          host.options.sandboxProfile === 'read-only'
            ? 'default'
            : host.efforts.permissionMode(binding.sessionId),
        sessionModel: host.efforts.sessionModel(binding.sessionId)
      },
      tools,
      (event) => host.emit(event)
    )
    bridge.configureMcp(additional ?? [])
    host.sessionModels.set(binding.sessionId, model)
    host.bridges.set(binding.sessionId, bridge)
    return bridge
  })().finally(() => {
    host.opening.delete(binding.sessionId)
  })
  host.opening.set(binding.sessionId, opening)
  return opening
}
