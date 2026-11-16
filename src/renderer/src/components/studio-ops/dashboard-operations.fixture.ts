import type { StudioDashboardOperations } from '../../../../shared/studio-dashboard-operations'
export function dashboardOperationsFixture(): StudioDashboardOperations {
  return {
    automations: [
      {
        automationId: 'automation',
        name: 'Original automation',
        enabled: true,
        nextRunAt: 1793577600000,
        lastRun: {
          runId: 'automation-run',
          status: 'dispatch_failed',
          scheduledFor: 1793574000000,
          target: {
            kind: 'automation',
            automationId: 'automation',
            runId: 'automation-run',
            hostId: 'local'
          }
        },
        target: { kind: 'automation', automationId: 'automation', hostId: 'local' }
      }
    ],
    automationRuns: [],
    workflows: [
      {
        verification: 'bound',
        ticketId: 'ticket',
        roomId: 'department',
        runId: 'run',
        name: 'Original method',
        status: 'blocked',
        startedAt: null,
        updatedAt: '2026-11-02T00:00:00Z',
        nodes: [
          {
            nodeId: 'gate',
            kind: 'approval',
            status: 'waiting_approval',
            attempts: 1,
            failureReason: 'original_source_blocked',
            target: {
              kind: 'workflow_run',
              ticketId: 'ticket',
              roomId: 'department',
              runId: 'run',
              nodeId: 'gate'
            }
          }
        ],
        target: { kind: 'workflow_run', ticketId: 'ticket', roomId: 'department', runId: 'run' }
      }
    ],
    externalWritebacks: [
      {
        ticketId: 'external-ticket',
        roomId: 'department',
        attemptId: 'attempt',
        status: 'unverifiable',
        blocker: 'original_sync_unknown',
        updatedAt: '2026-11-02T00:00:00Z',
        receiptId: null,
        target: { kind: 'ticket', ticketId: 'external-ticket', roomId: 'department' }
      }
    ],
    n8n: { configuration: 'configured', verification: 'unverified', lastCall: null },
    unavailable: []
  }
}
