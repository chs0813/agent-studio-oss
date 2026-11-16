export type OperationsDashboardSource = {
  name: 'Agent Evolve'
  url: string | null
  sourceUpdatedAt: string | null
  status: 'available' | 'unreachable' | 'authentication' | 'invalid_response' | 'unsupported_client'
}

export type OperationsDashboardSources = {
  observedAt: string
  evolve: OperationsDashboardSource
}
