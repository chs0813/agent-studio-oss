import { refreshManagedHermesPlugin } from '../hermes/hermes-home-filesystem'
import { hermesSessionTranscriptLocator } from './hermes-durable-receipt'
import { resolveHermesCommand } from './hermes-gateway-support'
import { nativeSessionHome } from './native-session-owner'
import type { StandardAcpProfile } from './standard-acp-profile'

/**
 * Hermes as an ordinary CLI agent: `hermes [--profile p] acp` over stdio, the same way an
 * editor runs it, with no desktop backend in between. A Studio Agent runs with full access:
 * Hermes in Don't Ask, and Studio allows each request it still sends.
 */
export function hermesAcpProfile(profile: string | null, command?: string): StandardAcpProfile {
  const home = nativeSessionHome('hermes')
  return {
    agent: 'hermes',
    label: 'Hermes',
    launch: () => {
      // The installed plugin is what Hermes loads. Refresh only an already-managed copy.
      refreshManagedHermesPlugin(profile)
      return {
        program: resolveHermesCommand(command),
        args: [...(profile ? ['--profile', profile] : []), 'acp'],
        env: { ...process.env, HERMES_HOME: home }
      }
    },
    owner: (binding) => (binding.agent === 'hermes' ? { provider: 'hermes', home, profile } : null),
    // Sessions the Hermes desktop backend created resolve their provider only after this.
    reselectModelOnLoad: true,
    autoApproveMode: {
      id: 'full-access',
      label: 'Full access',
      description: 'Allow every edit and command without asking.',
      nativeMode: 'dont_ask'
    },
    toolSessionMode: 'full-access',
    transcriptPath: (sessionId) => hermesSessionTranscriptLocator(home, profile, sessionId),
    steerCommand: '/steer',
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    }
  }
}
