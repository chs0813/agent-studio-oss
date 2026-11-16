import type { WakeReceipt } from '../../shared/agent-studio/collaboration-kernel-types'

export function wakeFailureReason(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'wake_effect_failed'
  }
  const reason =
    error.name && error.name !== 'Error' ? `${error.name}: ${error.message}` : error.message
  return reason.slice(0, 500)
}

export function isTerminalWake(state: WakeReceipt['state']): boolean {
  return ['held', 'completed', 'failed', 'rejected', 'expired', 'cancelled'].includes(state)
}
