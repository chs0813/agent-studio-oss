import { useLayoutEffect, useState } from 'react'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import {
  reduceNativeChatTurnTiming,
  selectNativeChatTurnStatuses,
  type NativeChatSettledTurns,
  type NativeChatTurnStatus,
  type NativeChatTurnTimingByTurn
} from '../../../../shared/native-chat-turn-status'

export type { NativeChatTurnStatus }

export function useNativeChatTurnStatus({
  messages,
  latestUserIndex,
  isWorking,
  workingStartedAt,
  settledTurns,
  thinking = false
}: {
  messages: readonly NativeChatMessage[]
  latestUserIndex: number
  isWorking: boolean
  workingStartedAt?: number | null
  /** Host-recorded durations; they outrank whatever this client observed. */
  settledTurns?: NativeChatSettledTurns | null
  /** Whether the turn is reasoning right now, derived from its journal content. */
  thinking?: boolean
}): {
  active: NativeChatTurnStatus | null
  completedByTurn: Readonly<Record<string, NativeChatTurnStatus>>
} {
  const latestUser = latestUserIndex !== -1 ? messages[latestUserIndex] : undefined
  const latestUserId = latestUser?.id ?? null
  const activeTurnKey = latestUserId ?? '__unanchored__'
  // Why: without a host start, the clock used to begin when this view mounted, so leaving
  // and reopening a running chat restarted it at 0. The prompt's own timestamp is the turn
  // start every provider records.
  const turnStartedAt = workingStartedAt ?? plausibleTurnStart(latestUser?.timestamp)
  const [timingByTurn, setTimingByTurn] = useState<NativeChatTurnTimingByTurn>({})

  useLayoutEffect(() => {
    const validTurnKeys = new Set(
      messages.filter((message) => message.role === 'user').map((message) => message.id)
    )
    setTimingByTurn((current) =>
      reduceNativeChatTurnTiming(current, {
        activeTurnKey,
        validTurnKeys,
        isWorking,
        workingStartedAt: turnStartedAt,
        now: Date.now()
      })
    )
  }, [activeTurnKey, isWorking, messages, turnStartedAt])

  return selectNativeChatTurnStatuses(timingByTurn, {
    activeTurnKey,
    isWorking,
    workingStartedAt: turnStartedAt,
    thinking,
    settledByTurn: settledTurns ?? undefined
  })
}

/** A prompt older than this is not the start of what is running now (a resumed or
 *  provider-initiated turn); the local clock is then the better guess. */
const MAX_PROMPT_ANCHOR_AGE_MS = 6 * 60 * 60 * 1000

export function plausibleTurnStart(
  timestamp: number | null | undefined,
  now: number = Date.now()
): number | null {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) {
    return null
  }
  const age = now - timestamp
  return age >= -60_000 && age <= MAX_PROMPT_ANCHOR_AGE_MS ? Math.min(timestamp, now) : null
}
