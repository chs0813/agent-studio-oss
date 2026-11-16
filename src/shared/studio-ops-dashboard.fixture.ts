import type { StudioTicket } from './studio-ticket'
import type { StudioOpsDashboardSnapshot } from './studio-ops-dashboard'
import { createEmptyRateLimitState } from './rate-limit-state-factory'

export function emptyDashboard(): StudioOpsDashboardSnapshot {
  return {
    revision: 1,
    observedAt: '2026-10-30T00:00:00Z',
    running: [],
    blocked: [],
    tickets: [],
    directMessages: [],
    events: [],
    alerts: [],
    pending: { revision: 0, items: [], unavailableSources: [] },
    quota: createEmptyRateLimitState(),
    unavailable: []
  }
}

export function dashboardTicket(overrides: Partial<StudioTicket> = {}): StudioTicket {
  return {
    schemaVersion: 1,
    ticketId: 'ticket',
    kind: 'work',
    hire: null,
    staffing: null,
    parentTicketId: null,
    title: 'Test ticket',
    goal: 'Deliver work',
    acceptance: 'Verified result',
    priority: 'normal',
    department: 'Development',
    unitId: 'development',
    projectId: null,
    requester: { kind: 'operator' },
    source: { kind: 'agent', roomId: 'source', agentId: 'lead' },
    status: 'open',
    waitingReason: null,
    returns: 0,
    dispatch: { roomId: 'department', eventId: 'dispatch', leadAgentId: 'lead' },
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: '2026-10-30T00:00:00Z',
    updatedAt: '2026-10-30T00:00:00Z',
    ...overrides
  }
}
