import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'

const isCompactionNotice = (message: NativeChatMessage): boolean =>
  message.blocks.some(
    (block) =>
      block.type === 'text' &&
      (block.presentation === 'compaction' || block.presentation === 'compact-summary')
  )

/**
 * Row the running turn's status line sits under: the turn's prompt, or the last compaction
 * notice after it, so the live status reads after "context compacted" rather than above it.
 */
export function nativeChatActiveLineAnchor(
  slots: readonly NativeChatTranscriptSlot[],
  turnKey: string
): string | null {
  const promptIndex = slots.findIndex(
    (slot) => slot.turnKey === turnKey && slot.message.role === 'user'
  )
  if (promptIndex === -1) {
    return null
  }
  let anchor = slots[promptIndex]!.message.id
  for (const slot of slots.slice(promptIndex + 1)) {
    if (slot.message.role === 'user') {
      break
    }
    const messages = slot.stepGroup
      ? slot.stepGroup.steps.map((step) => step.message)
      : [slot.message]
    if (messages.some(isCompactionNotice)) {
      anchor = slot.message.id
    }
  }
  return anchor
}
