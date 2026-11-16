import type { AgentStatusState } from '../../../../shared/agent-status-types'
import type {
  NativeChatSessionStatus,
  NativeChatTurnLifecycleState
} from '../../../../shared/native-chat-types'

export const NATIVE_CHAT_EXECUTION_STALE_AFTER_MS = 15_000

export type NativeChatExecutionPhase =
  | 'loading'
  | 'working'
  | 'waiting'
  | 'blocked'
  | 'completed'
  | 'interrupted'
  | 'error'
  | 'idle'

export type NativeChatExecutionStatusInput = Readonly<{
  sessionStatus: NativeChatSessionStatus
  hookState: AgentStatusState | null
  lifecycleState: NativeChatTurnLifecycleState | null
  now: number
  lastSignalAt: number | null
  stateStartedAt: number | null
}>

export type NativeChatExecutionStatus = Readonly<{
  phase: NativeChatExecutionPhase
  active: boolean
  stale: boolean
  elapsedMs: number | null
  lastSignalAgeMs: number | null
}>

export function deriveNativeChatExecutionStatus(
  input: NativeChatExecutionStatusInput
): NativeChatExecutionStatus {
  const phase = derivePhase(input)
  const active =
    phase === 'loading' || phase === 'working' || phase === 'waiting' || phase === 'blocked'
  const elapsedMs = boundedAge(input.now, input.stateStartedAt)
  const lastSignalAgeMs = boundedAge(input.now, input.lastSignalAt)
  return {
    phase,
    active,
    stale:
      active && lastSignalAgeMs !== null && lastSignalAgeMs >= NATIVE_CHAT_EXECUTION_STALE_AFTER_MS,
    elapsedMs,
    lastSignalAgeMs
  }
}

function derivePhase(input: NativeChatExecutionStatusInput): NativeChatExecutionPhase {
  if (input.sessionStatus === 'error') {
    return 'error'
  }
  if (input.lifecycleState === 'interrupted') {
    return 'interrupted'
  }
  if (input.lifecycleState === 'completed') {
    return 'completed'
  }
  if (input.hookState === 'blocked') {
    return 'blocked'
  }
  if (input.hookState === 'waiting') {
    return 'waiting'
  }
  if (input.sessionStatus === 'loading') {
    return 'loading'
  }
  if (
    input.sessionStatus === 'working' ||
    input.hookState === 'working' ||
    input.lifecycleState === 'working'
  ) {
    return 'working'
  }
  return 'idle'
}

function boundedAge(now: number, startedAt: number | null): number | null {
  if (startedAt === null || !Number.isFinite(startedAt)) {
    return null
  }
  return Math.max(0, now - startedAt)
}
