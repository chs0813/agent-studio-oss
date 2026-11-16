import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'

/** Split embedded native activity before folding; transcript and live rows use the same path. */
export function nativeChatActivitySlots(
  slots: readonly NativeChatTranscriptSlot[]
): NativeChatTranscriptSlot[] {
  return slots.flatMap((slot) => {
    if (slot.message.role !== 'assistant') {
      return [slot]
    }
    const thoughts = slot.message.blocks.filter(
      (block) => block.type === 'text' && block.presentation === 'reasoning'
    )
    const tools = slot.message.blocks.filter(
      (block) => block.type === 'tool-call' || block.type === 'tool-result'
    )
    if (!thoughts.length) {
      return [slot]
    }
    const prose = slot.message.blocks.filter(
      (block) =>
        block.type !== 'tool-call' &&
        block.type !== 'tool-result' &&
        !(block.type === 'text' && block.presentation === 'reasoning')
    )
    if (!prose.length && (!thoughts.length || !tools.length)) {
      return [{ ...slot, message: { ...slot.message, role: tools.length ? 'tool' : 'reasoning' } }]
    }
    const activity: NativeChatTranscriptSlot[] = []
    for (const [suffix, role, blocks] of [
      ['reasoning', 'reasoning', thoughts],
      ['tools', 'tool', tools]
    ] as const) {
      if (!blocks.length) {
        continue
      }
      activity.push({
        ...slot,
        receipt: undefined,
        status: undefined,
        turnDiff: undefined,
        message: { ...slot.message, id: `${slot.message.id}:${suffix}`, role, blocks },
        estimatedHeight: 72
      })
    }
    if (prose.length || slot.receipt || slot.status || slot.turnDiff) {
      activity.push({ ...slot, message: { ...slot.message, blocks: prose } })
    }
    return activity
  })
}
