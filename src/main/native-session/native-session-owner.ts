import { homedir } from 'node:os'
import { join } from 'node:path'
import { hermesProfileFromTranscriptPath } from '../../shared/hermes-profile-identity'
import type { ManagedAgentSystem } from '../../shared/managed-agent-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'

/** Main-only storage provenance, not authentication or terminal execution evidence. */
export type NativeSessionOwner = Readonly<{
  provider: ManagedAgentSystem
  home: string
  profile: string | null
}>

type OwnerSource = NativeSessionAdapter & {
  getNativeSessionOwner(binding: NativeSessionBinding): NativeSessionOwner | null
}

export function hermesNativeSessionOwner(
  home: string,
  profile: string | null,
  binding: NativeSessionBinding
): NativeSessionOwner | null {
  const requested =
    binding.agentInstanceId ?? hermesProfileFromTranscriptPath(binding.transcriptPath)
  if (binding.agent !== 'hermes' || (requested != null && requested !== profile)) {
    return null
  }
  return { provider: 'hermes', home, profile }
}

export function readNativeSessionOwner(
  adapter: NativeSessionAdapter | undefined,
  binding: NativeSessionBinding
): NativeSessionOwner | null {
  if (
    !adapter ||
    !('getNativeSessionOwner' in adapter) ||
    typeof adapter.getNativeSessionOwner !== 'function'
  ) {
    return null
  }
  return (adapter as OwnerSource).getNativeSessionOwner(binding)
}

export function nativeSessionHome(
  provider: 'claude' | 'codex' | 'grok' | 'hermes' | 'openclaw',
  env = process.env
): string {
  const home = env.HOME ?? homedir()
  if (provider === 'codex') {
    return env.CODEX_HOME ?? join(home, '.codex')
  }
  if (provider === 'hermes') {
    return env.HERMES_HOME ?? join(home, '.hermes')
  }
  if (provider === 'grok') {
    return env.GROK_HOME ?? join(home, '.grok')
  }
  if (provider === 'openclaw') {
    return env.OPENCLAW_STATE_DIR ?? join(home, '.openclaw')
  }
  return join(home, '.claude')
}
