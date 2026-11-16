import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { hermesProfileFromTranscriptPath } from '../../shared/hermes-profile-identity'
import {
  isDurableOpenClawGatewaySessionKey,
  mintOpenClawGatewaySessionKey
} from '../../shared/openclaw-gateway-session'

/** The caller owns workspace admission and durable creation/recovery; adapters own creation. */
export async function createIsolatedNativeSession(
  adapter: NativeSessionAdapter,
  source: NativeSessionBinding,
  cwd: string | null | undefined,
  creationId: string,
  tools?: NativeSessionToolSet
): Promise<Awaited<ReturnType<NonNullable<NativeSessionAdapter['createSession']>>>> {
  if (!adapter.createSession) {
    throw new Error('native_session_creation_unsupported')
  }
  const binding = isolatedNativeSessionCreateBinding(source, cwd, creationId)
  return adapter.createSession(binding, ...(adapter.supportsTools && tools ? [tools] : []))
}

/** The new owner also needs the exact profile/configuration used to create its session. */
export function isolatedNativeSessionCreateBinding(
  source: NativeSessionBinding,
  cwd: string | null | undefined,
  creationId: string
): NativeSessionBinding {
  const sourceSessionId = source.sessionId || source.sourceSessionId
  const originalInstance =
    source.agent === 'hermes'
      ? hermesProfileFromTranscriptPath(source.transcriptPath)
      : source.agent === 'openclaw' &&
          sourceSessionId &&
          isDurableOpenClawGatewaySessionKey(sourceSessionId)
        ? sourceSessionId.split(':')[1]
        : undefined
  const agentInstanceId = source.agentInstanceId ?? originalInstance
  let sessionId = ''
  if (source.agent === 'openclaw') {
    if (!source.managedAgentId) {
      throw new Error('native_session_creation_agent_identity_required')
    }
    sessionId = mintOpenClawGatewaySessionKey({
      managedAgentId: source.managedAgentId,
      agentInstanceId,
      conversationId: creationId
    })
  }
  const binding: NativeSessionBinding = {
    agent: source.agent,
    sessionId,
    ...(source.managedAgentId !== undefined ? { managedAgentId: source.managedAgentId } : {}),
    ...(sourceSessionId ? { sourceSessionId } : {}),
    ...(agentInstanceId != null ? { agentInstanceId } : {}),
    ...(source.model !== undefined ? { model: source.model } : {}),
    ...(source.effort !== undefined ? { effort: source.effort } : {}),
    ...(cwd != null ? { cwd } : {})
  }
  // A parent transcript is metadata provenance, never the new conversation's transcript.
  return binding
}
