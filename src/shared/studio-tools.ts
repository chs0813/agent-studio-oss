export type ExternalAgentReadiness = {
  providerId: 'grokbot'
  status: 'needsConfiguration'
  enabled: false
  credentialsConfigured: boolean
  blockers: ('webhook_credentials_missing' | 'callback_node_unconfigured' | 'acl_unverified')[]
}
