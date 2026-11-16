import { hermesSessionTranscriptLocator } from './hermes-durable-receipt'
import { resolveHermesCommand } from './hermes-gateway-support'
import { nativeSessionHome } from './native-session-owner'
import type { StandardAcpProfile, StandardAcpOptions } from './standard-acp-profile'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

export async function assertHermesMcpTransport(
  options: Pick<StandardAcpOptions, 'resolveMcpServers'> & { transport?: 'gateway' | 'acp' },
  binding: NativeSessionBinding
): Promise<void> {
  if (options.transport !== 'acp' && (await options.resolveMcpServers?.(binding))?.length) {
    throw new Error('studio_mcp_transport_unsupported')
  }
}

/**
 * Hermes as an ordinary CLI agent: `hermes [--profile p] acp` over stdio, the same way an
 * editor runs it, with no desktop backend in between. A Room conversation runs unattended,
 * so it uses Accept Edits: workspace edits proceed, sensitive paths still ask.
 */
export function hermesAcpProfile(profile: string | null, command?: string): StandardAcpProfile {
  const home = nativeSessionHome('hermes')
  return {
    agent: 'hermes',
    label: 'Hermes',
    launch: () => ({
      program: resolveHermesCommand(command),
      args: [...(profile ? ['--profile', profile] : []), 'acp'],
      env: { ...process.env, HERMES_HOME: home }
    }),
    owner: (binding) => (binding.agent === 'hermes' ? { provider: 'hermes', home, profile } : null),
    // Sessions the Hermes desktop backend created resolve their provider only after this.
    reselectModelOnLoad: true,
    toolSessionMode: 'accept_edits',
    transcriptPath: (sessionId) => hermesSessionTranscriptLocator(home, profile, sessionId),
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    }
  }
}
