import { createHash } from 'node:crypto'
import type { StudioOpsDashboardSnapshot } from '../../shared/studio-ops-dashboard'
import type {
  StudioOpsParameters,
  StudioRuntimeEventInput
} from '../../shared/studio-runtime-events'

export function runtimeAlerts(
  snapshot: Pick<StudioOpsDashboardSnapshot, 'running' | 'blocked' | 'tickets'>,
  failures: readonly { agentId: string; count: number }[],
  settings: StudioOpsParameters,
  now: number
): StudioRuntimeEventInput[] {
  const alerts: StudioRuntimeEventInput[] = []
  for (const item of [...snapshot.running, ...snapshot.blocked]) {
    const location = item.where
    const object = `${item.agentId}:${location.kind}:${location.kind === 'room' ? location.roomId : location.kind === 'session' ? location.sessionId : location.paneKey}`
    const base = {
      agentId: item.agentId,
      roomId: location.kind === 'room' ? location.roomId : null,
      sessionId: location.kind === 'session' ? location.sessionId : null
    }
    let rule: string | null = null
    if (item.reasonCode === 'quota_exhausted') {
      rule = 'quota_paused'
    } else if (
      item.state === 'working' &&
      now - Date.parse(item.since) >= settings.workingMinutes * 60_000
    ) {
      if (!item.lastActivityAt) {
        rule = 'progress_unverifiable'
      } else if (now - Date.parse(item.lastActivityAt) >= settings.workingMinutes * 60_000) {
        rule = 'execution_inactive'
      }
    } else if (
      (item.deliveryStatus === 'held' ||
        item.deliveryStatus === 'unknown' ||
        item.state === 'unverifiable') &&
      now - Date.parse(item.since) >= settings.heldMinutes * 60_000 &&
      item.reasonCode !== 'approval_pending'
    ) {
      rule = 'unresolved_delivery'
    }
    if (rule) {
      alerts.push({
        ...base,
        kind: 'alert',
        objectId: `${rule}:${createHash('sha256').update(object).digest('hex')}`,
        state: 'active',
        reason: rule,
        level: rule === 'progress_unverifiable' ? 'info' : 'warn'
      })
    }
  }
  for (const item of snapshot.tickets) {
    if (item.stalled) {
      alerts.push({
        kind: 'alert',
        objectId: `ticket_stalled:${item.ticket.ticketId}`,
        ticketId: item.ticket.ticketId,
        roomId: item.ticket.dispatch?.roomId ?? null,
        state: 'active',
        reason: 'ticket_stalled',
        level: 'warn'
      })
    }
  }
  for (const item of failures) {
    if (item.count >= settings.failureCount) {
      alerts.push({
        kind: 'alert',
        objectId: `repeated_failure:${item.agentId}`,
        agentId: item.agentId,
        state: 'active',
        reason: 'repeated_failure',
        level: 'error',
        count: item.count
      })
    }
  }
  return alerts
}
