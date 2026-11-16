import { useMemo } from 'react'
import { usePendingNativeApprovals } from './use-pending-native-approvals'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'

/** What the running turn is doing right now, beyond how long it has been going. */
export type NativeChatRunningStep = { kind: 'tool' | 'approval'; tool: string }

/** The newest tool call of the turn that has no result yet, if any. */
export function nativeChatRunningTool(
  messages: readonly NativeChatMessage[],
  turnStart: number
): string | null {
  const answered = new Set<string>()
  for (let index = messages.length - 1; index > turnStart; index -= 1) {
    const blocks = messages[index]?.blocks ?? []
    for (let block = blocks.length - 1; block >= 0; block -= 1) {
      const item = blocks[block]
      if (item?.type === 'tool-result' && item.callId) {
        answered.add(item.callId)
      } else if (
        item?.type === 'tool-call' &&
        item.state !== 'completed' &&
        item.state !== 'failed' &&
        !(item.callId && answered.has(item.callId))
      ) {
        return item.name
      }
    }
  }
  return null
}

/** Whether this session has a provider request waiting on the user, read from the
 *  same inbox the approval dialog uses, so the chat says why the turn is not moving. */
function useNativeChatSessionAwaitingApproval(sessionId: string | null, active: boolean): boolean {
  const { items } = usePendingNativeApprovals()
  return active && !!sessionId && items.some((item) => item.binding.sessionId === sessionId)
}

export function useNativeChatRunningStep(
  messages: readonly NativeChatMessage[],
  turnStart: number,
  sessionId: string | null,
  isWorking: boolean
): NativeChatRunningStep | null {
  const tool = isWorking && turnStart !== -1 ? nativeChatRunningTool(messages, turnStart) : null
  const awaiting = useNativeChatSessionAwaitingApproval(sessionId, tool !== null)
  const kind = awaiting ? 'approval' : 'tool'
  // Stable while the step is unchanged, so the memoized activity line does not re-render.
  return useMemo(() => (tool ? { kind, tool } : null), [kind, tool])
}
