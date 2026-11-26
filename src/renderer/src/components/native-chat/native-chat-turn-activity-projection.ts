import { deriveNativeChatRowContent } from './native-chat-row-content'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import { nativeChatActivitySlots } from './native-chat-activity-slots'
import { groupNativeChatLiveTurnSteps } from './native-chat-live-turn-steps'
import { startsAgentRound } from './native-chat-agent-rounds'

/** Upper bound of an expanded turn's steps box; longer runs scroll inside it. */
export const NATIVE_CHAT_ACTIVITY_BOX_HEIGHT = 360

/** Group key of the rows before the first loaded prompt: the tail of a turn whose prompt sits in
 *  an unloaded page or before a compaction. */
export const NATIVE_CHAT_PRELUDE_TURN_KEY = 'native-chat:prelude'
const FOLDED_GROUP_ROW_HEIGHT = 36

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

function isActivityRow(slot: NativeChatTranscriptSlot): boolean {
  const content = deriveNativeChatRowContent(slot.message.blocks)
  return (
    slot.message.phase === 'commentary' ||
    slot.message.role === 'reasoning' ||
    slot.message.role === 'tool' ||
    content.tools.length > 0 ||
    content.subagentGroups.length > 0
  )
}

/**
 * The answers that closed each earlier round of a turn the agent resumed on its own (see
 * startsAgentRound): they stay in the chat instead of folding as steps of the later round.
 */
function earlierRoundAnswers(
  group: readonly NativeChatTranscriptSlot[]
): ReadonlySet<NativeChatTranscriptSlot> {
  const answers = new Set<NativeChatTranscriptSlot>()
  let roundStart = 0
  const closeRound = (end: number) => {
    const round = group.slice(roundStart, end)
    const lastActivity = round.findLastIndex(isActivityRow)
    round.forEach((slot, index) => {
      if (index > lastActivity && slot.message.role === 'assistant') {
        answers.add(slot)
      }
    })
  }
  group.forEach((slot, index) => {
    if (startsAgentRound(slot.message, group[index - 1]?.message)) {
      closeRound(index)
      roundStart = index
    }
  })
  return answers
}

/** A settled turn's steps as one closed group row in place of its first step. */
function foldWithoutPrompt(
  activity: NativeChatTranscriptSlot[],
  expandedKeys: ReadonlySet<string>
): Map<NativeChatTranscriptSlot, NativeChatTranscriptSlot | null> {
  const rows = new Map<NativeChatTranscriptSlot, NativeChatTranscriptSlot | null>()
  const first = activity[0]
  const key = `${first.message.id}:steps`
  const expanded = expandedKeys.has(key)
  activity.forEach((slot) => rows.set(slot, null))
  rows.set(first, {
    ...first,
    receipt: undefined,
    status: undefined,
    turnDiff: undefined,
    activityCount: undefined,
    message: { ...first.message, id: key },
    stepGroup: { key, steps: activity, expanded },
    estimatedHeight: FOLDED_GROUP_ROW_HEIGHT + (expanded ? NATIVE_CHAT_ACTIVITY_BOX_HEIGHT : 0)
  })
  return rows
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
    const turnKey = slot.turnKey ?? NATIVE_CHAT_PRELUDE_TURN_KEY
    const group = byTurn.get(turnKey) ?? []
    group.push(slot)
    byTurn.set(turnKey, group)
  }
  // By slot, not message id: Claude records a turn's thinking and its answer as two rows
  // sharing one message id, and folding the thinking must not fold the answer with it.
  const hidden = new Set<NativeChatTranscriptSlot>()
  const activityCounts = new Map<NativeChatTranscriptSlot, number>()
  const workedSeconds = new Map<NativeChatTranscriptSlot, number>()
  const expandedActivityByPrompt = new Map<NativeChatTranscriptSlot, NativeChatTranscriptSlot[]>()
  const liveReplacements = new Map<NativeChatTranscriptSlot, NativeChatTranscriptSlot | null>()
  for (const [turnKey, group] of byTurn) {
    if (turnKey === liveTurnKey && turnKey === NATIVE_CHAT_PRELUDE_TURN_KEY) {
      // A running turn whose prompt is not loaded keeps its rows as they stream.
      continue
    }
    if (turnKey === liveTurnKey) {
      const grouped = groupNativeChatLiveTurnSteps(group, expandedTurnIds, isVisibleNotice)
      grouped.forEach((replacement, slot) => liveReplacements.set(slot, replacement))
      continue
    }
    const prompt = group.find((slot) => slot.message.role === 'user')
    const activityEnd = group.findLastIndex(isActivityRow)
    const roundAnswers = earlierRoundAnswers(group)
    const activity = group.filter((slot, index) => {
      if (isVisibleNotice(slot) || roundAnswers.has(slot)) {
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
    const concluded = group.some(
      (slot, index) =>
        index > activityEnd && slot.message.role === 'assistant' && !isVisibleNotice(slot)
    )
    if (!prompt && concluded) {
      // No prompt row to hang the fold on. Why: a long Claude turn reopened after compaction
      // (or paged) loads without its prompt, so every tool row and progress line stayed open.
      foldWithoutPrompt(activity, expandedTurnIds).forEach((row, slot) =>
        liveReplacements.set(slot, row)
      )
      continue
    }
    if (!prompt) {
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
