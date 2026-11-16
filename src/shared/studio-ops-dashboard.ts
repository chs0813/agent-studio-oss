import type { UsageMeasurementSnapshot, UsageCostWeights } from './session-usage-measurements'
import type {
  StudioWorkflowNodeHistoryInput,
  StudioWorkflowNodeHistoryResponse
} from './studio-workflow-node-history'
import type { StudioDashboardOperations } from './studio-dashboard-operations'
import type { StudioUsageSnapshot } from './studio-usage'
import type { StudioUsageControls } from './studio-usage-controls'
import type { ClaudeUsageRange } from './claude-usage-types'
import type { StudioRuntimeEvent } from './studio-runtime-events'
import type { StudioAgentActivity } from './studio-agent-activity'
import type { StudioPendingActionsSnapshot } from './studio-pending-actions'
import type { StudioTicket } from './studio-ticket'
import type { RateLimitState } from './rate-limit-types'
import type { StudioDirectMessageSummary } from './studio-direct-message'

export type StudioDashboardActivity = Omit<StudioAgentActivity, 'model'> & {
  agentName: string
  system: string
  model: string | null
}

export type StudioTicketActivity = {
  ticketId: string
  roomId: string
  eventId: string
  at: string
}

export type StudioDashboardTicket = {
  ticket: StudioTicket
  leadName: string | null
  lastActivity: StudioTicketActivity | null
  stalled: boolean
  staleAt: string | null
}

export type StudioOpsDashboardSnapshot = {
  revision: number
  observedAt: string
  running: StudioDashboardActivity[]
  blocked: StudioDashboardActivity[]
  pending: StudioPendingActionsSnapshot
  tickets: StudioDashboardTicket[]
  directMessages: StudioDirectMessageSummary[]
  events: StudioRuntimeEvent[]
  alerts: StudioRuntimeEvent[]
  quota: RateLimitState
  operations?: StudioDashboardOperations
  unavailable: string[]
}

export type StudioOpsDashboardApi = {
  getWorkflowNodeHistory(
    input: StudioWorkflowNodeHistoryInput
  ): Promise<StudioWorkflowNodeHistoryResponse>
  getSnapshot(): Promise<StudioOpsDashboardSnapshot>
  getMeasurements(
    range: 'today' | '7d',
    weights: UsageCostWeights,
    refresh?: boolean
  ): Promise<UsageMeasurementSnapshot>
  getUsage(range: ClaudeUsageRange, refresh?: boolean): Promise<StudioUsageSnapshot>
  /** Wake budget, held messages, reserves and quota alerts; null when not composed. */
  getUsageControls(): Promise<StudioUsageControls | null>
  onUsageChanged(listener: () => void): () => void
  getEvent(id: string): Promise<StudioRuntimeEvent | null>
  runInspection(): Promise<StudioRuntimeEvent | null>
  exportDiagnostics(
    day: string
  ): Promise<{ day: string; events: StudioRuntimeEvent[]; truncated: boolean }>
  onOpenEvent(listener: (id: string) => void): () => void
  onChanged(listener: (update: StudioOpsDashboardUpdate) => void): () => void
}

export type StudioOpsDashboardUpdate = {
  revision: number
  observedAt: string
  changed: Partial<Omit<StudioOpsDashboardSnapshot, 'revision' | 'observedAt'>>
}

export function applyStudioDashboardUpdate(
  snapshot: StudioOpsDashboardSnapshot,
  update: StudioOpsDashboardUpdate
): StudioOpsDashboardSnapshot | null {
  if (update.revision <= snapshot.revision) {
    return snapshot
  }
  if (update.revision !== snapshot.revision + 1) {
    return null
  }
  return {
    ...snapshot,
    ...update.changed,
    revision: update.revision,
    observedAt: update.observedAt
  }
}
