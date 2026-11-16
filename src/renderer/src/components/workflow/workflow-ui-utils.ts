import { i18n, translate } from '@/i18n/i18n'

export function createWorkflowUiId(prefix: string): string {
  const suffix =
    globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `${prefix}-${suffix}`
}

export function workflowStatusVariant(
  status: string
): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'completed') {
    return 'default'
  }
  if (status === 'failed' || status === 'blocked' || status === 'cancelled') {
    return 'destructive'
  }
  if (status === 'waiting_approval') {
    return 'secondary'
  }
  return 'outline'
}

export function formatWorkflowStatus(status: string): string {
  const labels: Record<string, () => string> = {
    queued: () => translate('agentStudio.workflow.status.queued', 'Queued'),
    leased: () => translate('agentStudio.workflow.status.leased', 'Leased'),
    running: () => translate('agentStudio.workflow.status.running', 'Running'),
    waiting_approval: () =>
      translate('agentStudio.workflow.status.waitingApproval', 'Waiting for approval'),
    completed: () => translate('agentStudio.workflow.status.completed', 'Completed'),
    failed: () => translate('agentStudio.workflow.status.failed', 'Failed'),
    blocked: () => translate('agentStudio.workflow.status.blocked', 'Blocked'),
    cancelled: () => translate('agentStudio.workflow.status.cancelled', 'Cancelled')
  }
  return labels[status]?.() ?? status
}

export function formatWorkflowUpdatedAt(value: string): string {
  const time = Date.parse(value)
  if (!Number.isFinite(time)) {
    return value
  }
  return new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(time)
}
