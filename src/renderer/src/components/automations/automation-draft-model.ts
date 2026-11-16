import { getAgentCatalog } from '@/lib/agent-catalog'
import { readManagedAgentInstances } from '../sessions/managed-agent-registry'
import type { Automation, AutomationPrecheck } from '../../../../shared/automations-types'
import type { AutomationWorkflowRef } from '../../../../shared/automation-workflow-ref'
import { normalizeAutomationWorkflowRef } from '../../../../shared/automation-workflow-ref'
import { buildAutomationCronSchedule } from '../../../../shared/automation-schedule-occurrences'
import type { Worktree } from '../../../../shared/worktree/types'
import type { AutomationDraft } from './AutomationEditorDialog'

export const AUTOMATION_DEFAULT_TIME = '09:00'

export function getDefaultWorktree(worktrees: readonly Worktree[]): Worktree | null {
  return worktrees.find((worktree) => worktree.isMainWorktree) ?? worktrees[0] ?? null
}

export function formatTimeInput(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

export function parseDraftTime(time: string): { hour: number; minute: number } {
  const [rawHour, rawMinute] = time.split(':').map((part) => Number(part))
  return {
    hour: Number.isInteger(rawHour) && rawHour >= 0 && rawHour <= 23 ? rawHour : 9,
    minute: Number.isInteger(rawMinute) && rawMinute >= 0 && rawMinute <= 59 ? rawMinute : 0
  }
}

export function buildDraftPrecheck(draft: AutomationDraft): AutomationPrecheck | null {
  const command = draft.precheckCommand.trim()
  if (!command) {
    return null
  }
  const rawTimeout = Number(draft.precheckTimeoutSeconds)
  return {
    command,
    timeoutSeconds: Number.isFinite(rawTimeout) ? rawTimeout : 60
  }
}

/** Build a strict published-template reference from the editor without copying its definition. */
export function buildAutomationWorkflowRef(draft: AutomationDraft): AutomationWorkflowRef | null {
  if (draft.action && draft.action.type !== 'prompt_agent') {
    return null
  }
  if (draft.executionKind !== 'workflow') {
    return null
  }
  const workflowId = draft.workflowId?.trim() ?? ''
  const version = Number(draft.workflowVersion)
  if (
    !workflowId ||
    (draft.workflowExecutionAuthority !== 'n8n' && (!Number.isInteger(version) || version < 1))
  ) {
    throw new Error('Choose a published Workflow template and version.')
  }
  const rawInput = draft.workflowInput?.trim() ?? ''
  let input: unknown
  if (rawInput) {
    try {
      input = JSON.parse(rawInput)
    } catch {
      throw new Error('Workflow input must be valid JSON.')
    }
  }
  return normalizeAutomationWorkflowRef({
    workflowId,
    version: draft.workflowExecutionAuthority === 'n8n' ? draft.workflowVersion : version,
    ...(draft.workflowExecutionAuthority === 'n8n'
      ? {
          executionAuthority: 'n8n',
          engineConnectionId: draft.workflowEngineConnectionId,
          webhookPath: draft.workflowWebhookPath
        }
      : draft.workflowExecutionAuthority === 'native_orchestration'
        ? { executionAuthority: 'native_orchestration' as const }
        : {}),
    ...(input === undefined ? {} : { input })
  })
}

export function buildHermesCronSchedule(draft: AutomationDraft): string {
  if (draft.preset === 'custom') {
    return draft.customSchedule.trim()
  }
  const { hour, minute } = parseDraftTime(draft.time)
  return buildAutomationCronSchedule({
    preset: draft.preset,
    hour,
    minute,
    dayOfWeek: Number(draft.dayOfWeek)
  })
}

export function getAgentLabel(agentId: string | undefined): string {
  return getAgentCatalog().find((agent) => agent.id === agentId)?.label ?? agentId ?? 'Agent 不可用'
}

export function automationAgentSystem(automation: Automation) {
  if (automation.workflowRef) {
    return undefined
  }
  return automation.managedAgentId
    ? readManagedAgentInstances().find((agent) => agent.id === automation.managedAgentId)?.system
    : automation.agentId
}

export function automationAgentLabel(automation: Automation): string {
  if (automation.action?.type === 'open_ticket') {
    return '工单'
  }
  if (automation.action?.type === 'run_workflow') {
    return '方法模板 · 工单'
  }
  if (automation.workflowRef) {
    return 'Workflow'
  }
  if (!automation.managedAgentId) {
    return getAgentLabel(automation.agentId)
  }
  return (
    readManagedAgentInstances().find((agent) => agent.id === automation.managedAgentId)
      ?.displayName ?? 'Agent 不可用'
  )
}
