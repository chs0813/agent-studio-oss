import type { ManagedAgentSystem } from './managed-agent-types'

export type N8nWorkflowAgentChoice = {
  id: string
  displayName: string
  system: ManagedAgentSystem
  available: boolean
}
