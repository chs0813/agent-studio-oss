import type { N8nExecutionSummary } from './workflow-n8n-engine-types'
import type { NativeChatQueueItem } from './native-chat-message-queue'
import { z } from 'zod'
export const N8N_TERMINAL_EXECUTION_STATUSES = ['success', 'error', 'canceled', 'crashed'] as const
export function isTerminalN8nExecution(execution: { status: string }): boolean {
  return N8N_TERMINAL_EXECUTION_STATUSES.some((status) => status === execution.status)
}

export const N8nBusinessApprovalRefSchema = z.string().regex(/^sha256:[a-f0-9]{64}$/)
export const N8nBusinessApprovalNotesSchema = z.string().max(10_000)
export const N8nBusinessApprovalFeedbackSchema = z
  .object({
    approvalRef: N8nBusinessApprovalRefSchema,
    notes: N8nBusinessApprovalNotesSchema.optional()
  })
  .strict()
export type N8nBusinessApprovalFeedback = z.infer<typeof N8nBusinessApprovalFeedbackSchema>

export const N8nBusinessDecisionSchema = z.enum(['approved', 'rejected', 'revise'])
export type N8nBusinessDecision = z.infer<typeof N8nBusinessDecisionSchema>
export type N8nNativeTaskControl =
  | { state: 'none' }
  | { state: 'unverifiable' }
  | {
      state: 'known'
      id: string
      managedAgentId: string
      status: NativeChatQueueItem['status']
      /** Queue error code only; provider wording is never carried. */
      errorCode?: string
    }
export type N8nExecutionControls = {
  execution: N8nExecutionSummary
  businessApproval: boolean
  businessApprovalPrompt?: string
  businessApprovalRef?: string
  businessApprovalDecisions?: N8nBusinessDecision[]
  businessApprovalPreviousNotes?: string
  /** One actual task with the most restrictive state, retained for older clients. */
  nativeTask: N8nNativeTaskControl
  nativeTasks?: {
    identityKey: string
    nodeId: string
    managedAgentId: string
    task: N8nNativeTaskControl
  }[]
  cancellationPending: boolean
}

export function n8nNativeTaskControls(controls: N8nExecutionControls): N8nNativeTaskControl[] {
  return [controls.nativeTask, ...(controls.nativeTasks?.map((entry) => entry.task) ?? [])]
}

export function isN8nNativeTaskUnverifiable(task: N8nNativeTaskControl): boolean {
  return task.state === 'unverifiable' || (task.state === 'known' && task.status === 'unknown')
}

export function isN8nNativeTaskLive(task: N8nNativeTaskControl): boolean {
  return (
    task.state === 'known' &&
    ['queued', 'dispatching', 'submitted', 'working'].includes(task.status)
  )
}

/** Select an actual receipt; never synthesize a task ID or native terminal state. */
export function representativeN8nNativeTask(tasks: N8nNativeTaskControl[]): N8nNativeTaskControl {
  return (
    tasks.find(isN8nNativeTaskUnverifiable) ??
    tasks.find(isN8nNativeTaskLive) ??
    tasks.find((task) => task.state === 'known' && task.status !== 'completed') ??
    tasks.find((task) => task.state === 'known') ?? { state: 'none' }
  )
}

/** Flow termination does not prove that its accepted native task has exited. */
export function canCancelN8nExecution(controls: N8nExecutionControls): boolean {
  if (
    controls.cancellationPending ||
    n8nNativeTaskControls(controls).some(isN8nNativeTaskUnverifiable)
  ) {
    return false
  }
  return (
    ['running', 'waiting', 'new'].includes(controls.execution.status) ||
    n8nNativeTaskControls(controls).some(isN8nNativeTaskLive)
  )
}

/** A workflow error cannot authorize another execution while its native task may be live. */
export function canRetryN8nExecution(controls: N8nExecutionControls): boolean {
  return (
    controls.execution.status === 'error' &&
    n8nNativeTaskControls(controls).every(
      (task) =>
        task.state === 'none' ||
        (task.state === 'known' &&
          ['completed', 'interrupted', 'cancelled', 'failed'].includes(task.status))
    )
  )
}
