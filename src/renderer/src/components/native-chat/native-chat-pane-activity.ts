import type { AgentStatusState } from '../../../../shared/agent-status-types'
import type { NativeChatTurnLifecycleState } from '../../../../shared/native-chat-types'

export type NativeChatPaneActivityTransition = {
  status: 'working' | 'done' | null
  markUnread: boolean
}

const NATIVE_CHAT_TURN_KEY_PREFIX = 'native-chat:'
export const NATIVE_CHAT_PENDING_TURN_KEY = `${NATIVE_CHAT_TURN_KEY_PREFIX}pending`

export function nativeChatPaneTurnKey(turnId: string): string {
  return `${NATIVE_CHAT_TURN_KEY_PREFIX}${turnId}`
}

/**
 * Projects structured-provider turn lifecycle into the existing pane activity
 * authority. Waiting and blocked hook states remain richer than the generic
 * provider `working` signal, while terminal provider evidence closes stale
 * hook state and emits one completion notification.
 */
export function resolveNativeChatPaneActivityTransition(args: {
  enabled: boolean
  isWorking: boolean
  existingState: AgentStatusState | null
  existingTurnId: string | null
  lifecycleState: NativeChatTurnLifecycleState | null
  lifecycleTurnId: string | null
  hasTerminalError?: boolean
}): NativeChatPaneActivityTransition {
  if (!args.enabled) {
    return { status: null, markUnread: false }
  }

  const existingStateIsActive =
    args.existingState === 'working' ||
    args.existingState === 'waiting' ||
    args.existingState === 'blocked'
  const terminal =
    args.lifecycleState === 'completed' ||
    args.lifecycleState === 'interrupted' ||
    args.hasTerminalError === true
  const hasConcreteWorkingTurn = args.lifecycleState === 'working' && args.lifecycleTurnId !== null
  const sameObservedTurn =
    args.lifecycleTurnId !== null &&
    args.existingTurnId === nativeChatPaneTurnKey(args.lifecycleTurnId)

  // Current session state wins while the lifecycle stream catches up from the
  // previous turn. A namespaced turn key is attached once working lifecycle
  // for the new provider turn arrives.
  if (args.hasTerminalError !== true && args.isWorking) {
    const sameWorkingTurn = hasConcreteWorkingTurn && sameObservedTurn
    // Why: providers may report a working lifecycle before assigning its turn id;
    // keep that gap idempotent so an external-store Effect cannot update-loop.
    const samePendingTurn =
      !hasConcreteWorkingTurn && args.existingTurnId === NATIVE_CHAT_PENDING_TURN_KEY
    const shouldStart = !existingStateIsActive || (!sameWorkingTurn && !samePendingTurn)
    return { status: shouldStart ? 'working' : null, markUnread: false }
  }

  if (terminal && existingStateIsActive) {
    return { status: 'done', markUnread: sameObservedTurn }
  }

  return { status: null, markUnread: false }
}
