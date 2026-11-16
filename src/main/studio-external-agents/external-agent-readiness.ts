import type { ExternalAgentReadiness } from '../../shared/studio-tools'
import { readGrokbotCredentials } from './grokbot-webhook-dispatch'

/** Setup inspection must not construct the runtime: construction reconciles tasks and starts timers. */
export function readExternalAgentReadiness(
  readCredentials: typeof readGrokbotCredentials = readGrokbotCredentials
): ExternalAgentReadiness {
  const credentialsConfigured = Boolean(readCredentials())
  return {
    providerId: 'grokbot',
    status: 'needsConfiguration',
    enabled: false,
    credentialsConfigured,
    blockers: [
      ...(credentialsConfigured ? [] : ['webhook_credentials_missing' as const]),
      'callback_node_unconfigured',
      'acl_unverified'
    ]
  }
}
