import { deriveNativeChatRowContent } from './native-chat-row-content'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import { nativeChatActivitySlots } from './native-chat-activity-slots'
import { groupNativeChatLiveTurnSteps } from './native-chat-live-turn-steps'

/** Upper bound of an expanded turn's steps box; longer runs scroll inside it. */
export const NATIVE_CHAT_ACTIVITY_BOX_HEIGHT = 360

function isVisibleNotice(slot: NativeChatTranscriptSlot): boolean {
  return (
    Boolean(slot.receipt || slot.turnDiff) ||
    slot.message.blocks.some(
      (block) =>
        (block.type === 'tool-result' && block.isError) ||
        (block.type === 'tool-call' && block.state === 'failed') ||
        (block.type === 'text' && (block.tone === 'error' || block.tone === 'warning'))
    )
  )
}

/** Fold provider activity without hiding answers, failures or actionable notices. */
export function projectNativeChatTurnActivity(
  slots: readonly NativeChatTranscriptSlot[],
  expandedTurnIds: ReadonlySet<string>,
  /** The turn still running: its steps fold run by run and what it says stays visible. */
  liveTurnKey?: string
): NativeChatTranscriptSlot[] {
  const activitySlots = nativeChatActivitySlots(slots)
  const byTurn = new Map<string, NativeChatTranscriptSlot[]>()
  for (const slot of activitySlots) {
    if (slot.turnKey) {
      const group = byTurn.get(slot.turnKey) ?? []
      group.push(slot)
      byTurn.set(slot.turnKey, group)
    }
  }
  // By slot, not message id: Claude records a turn's thinking and its answer as two rows
  // sharing one message id, and folding the thinking must not fold the answer with it.
  const hidden = new Set<NativeChatTranscriptSlot>()
  const activityCounts = new Map<NativeChatTranscriptSlot, number>()
  const workedSeconds = new Map<NativeChatTranscriptSlot, number>()
  const expandedActivityByPrompt = new Map<NativeChatTranscriptSlot, NativeChatTranscriptSlot[]>()
  const liveReplacements = new Map<NativeChatTranscriptSlot, NativeChatTranscriptSlot | null>()
  for (const [turnKey, group] of byTurn) {
    if (turnKey === liveTurnKey) {
      const grouped = groupNativeChatLiveTurnSteps(group, expandedTurnIds, isVisibleNotice)
      grouped.forEach((replacement, slot) => liveReplacements.set(slot, replacement))
      continue
    }
    const prompt = group.find((slot) => slot.message.role === 'user')
    const activityEnd = group.findLastIndex((slot) => {
      const content = deriveNativeChatRowContent(slot.message.blocks)
      return (
        slot.message.phase === 'commentary' ||
        slot.message.role === 'reasoning' ||
        slot.message.role === 'tool' ||
        content.tools.length > 0 ||
        content.subagentGroups.length > 0
      )
    })
    if (!prompt) {
      continue
    }
    const activity = group.filter((slot, index) => {
      if (isVisibleNotice(slot)) {
        return false
      }
      if (slot.message.role === 'reasoning' || slot.message.role === 'tool') {
        return true
      }
      if (slot.message.role !== 'assistant' || slot.message.phase === 'final_answer') {
        return false
      }
      return index <= activityEnd
    })
    if (activity.length === 0) {
      continue
    }
    activityCounts.set(prompt, activity.length)
    const started = prompt.message.timestamp
    const ended = group.findLast((slot) => slot.message.timestamp !== null)?.message.timestamp
    if (started !== null && ended != null && ended >= started) {
      workedSeconds.set(prompt, (ended - started) / 1000)
    }
    // Folded or not, the steps leave the main list; expanded ones render inside the
    // prompt row's bounded scroll box so opening a long turn cannot flood the chat.
    activity.forEach((slot) => hidden.add(slot))
    if (expandedTurnIds.has(turnKey)) {
      expandedActivityByPrompt.set(prompt, activity)
    }
  }
  return activitySlots.flatMap((slot) => {
    const live = liveReplacements.get(slot)
    if (live !== undefined) {
      return live ? [live] : []
    }
    if (hidden.has(slot)) {
      return []
    }
    const activityCount = activityCounts.get(slot)
    return [
      activityCount
        ? {
            ...slot,
            activityCount,
            activityWorkedSeconds: workedSeconds.get(slot),
            ...(expandedActivityByPrompt.has(slot)
              ? { expandedActivity: expandedActivityByPrompt.get(slot) }
              : {}),
            estimatedHeight:
              slot.estimatedHeight +
              (slot.status ? 0 : 48) +
              (expandedActivityByPrompt.has(slot) ? NATIVE_CHAT_ACTIVITY_BOX_HEIGHT : 0)
          }
        : slot
    ]
  })
}
