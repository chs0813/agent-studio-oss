import { deriveNativeChatRowContent } from './native-chat-row-content'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'

/** Expanded height of one step group's box; longer runs scroll inside it. */
const STEP_GROUP_BOX_HEIGHT = 360
const STEP_GROUP_ROW_HEIGHT = 36

function isStep(slot: NativeChatTranscriptSlot): boolean {
  const { role } = slot.message
  if (role === 'reasoning' || role === 'tool') {
    return true
  }
  if (role !== 'assistant') {
    return false
  }
  // An assistant row that only carries tool calls is a step; one that says something is not.
  const content = deriveNativeChatRowContent(slot.message.blocks)
  return (
    content.markdown.trim().length === 0 &&
    (content.tools.length > 0 || content.subagentGroups.length > 0)
  )
}

/**
 * The running turn, laid out like Codex: what the agent says stays in the conversation, and
 * each run of steps between two of those lines folds into one row that opens on click.
 * Returns, per slot of the turn, its replacement: the group row for a run's first step,
 * null for the run's other steps. Visible notices (failures, warnings) break a run.
 */
export function groupNativeChatLiveTurnSteps(
  turn: readonly NativeChatTranscriptSlot[],
  expandedKeys: ReadonlySet<string>,
  isVisibleNotice: (slot: NativeChatTranscriptSlot) => boolean
): Map<NativeChatTranscriptSlot, NativeChatTranscriptSlot | null> {
  const replacements = new Map<NativeChatTranscriptSlot, NativeChatTranscriptSlot | null>()
  let run: NativeChatTranscriptSlot[] = []
  const flush = (): void => {
    const first = run[0]
    if (!first) {
      return
    }
    const key = `${first.message.id}:steps`
    const expanded = expandedKeys.has(key)
    run.forEach((slot) => replacements.set(slot, null))
    replacements.set(first, {
      ...first,
      receipt: undefined,
      status: undefined,
      turnDiff: undefined,
      activityCount: undefined,
      message: { ...first.message, id: key },
      stepGroup: { key, steps: run, expanded },
      estimatedHeight: STEP_GROUP_ROW_HEIGHT + (expanded ? STEP_GROUP_BOX_HEIGHT : 0)
    })
    run = []
  }
  for (const slot of turn) {
    if (slot.message.role !== 'user' && !isVisibleNotice(slot) && isStep(slot)) {
      run.push(slot)
    } else {
      flush()
    }
  }
  flush()
  return replacements
}
