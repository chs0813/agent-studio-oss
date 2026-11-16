import type { NativeChatBlock, NativeChatMessage } from '../../shared/native-chat-types'
import { claudeContentBlocks } from '../native-chat/transcript-record-blocks'

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

/** Match Claude's message identity so its durable transcript replaces live previews. */
export class ClaudeStreamItems {
  private id = ''
  private blocks: NativeChatBlock[] = []
  private inputs = new Map<number, string>()

  hasMessages(): boolean {
    return Boolean(this.id && this.blocks.length)
  }

  receive(frame: unknown, turnId: string): NativeChatMessage | null {
    if (!record(frame)) {
      return null
    }
    const event = record(frame.event) ? frame.event : undefined
    const message = record(frame.message) ? frame.message : undefined
    if (frame.type === 'assistant' && message && typeof message.id === 'string') {
      this.id = message.id
      this.blocks = claudeContentBlocks(message.content)
    } else if (event?.type === 'message_start' && record(event.message)) {
      this.id = typeof event.message.id === 'string' ? event.message.id : ''
      this.blocks = []
      this.inputs.clear()
      return null
    } else if (event && typeof event.index === 'number') {
      const index = event.index
      if (event.type === 'content_block_start' && record(event.content_block)) {
        const block = event.content_block
        this.blocks[index] =
          block.type === 'thinking'
            ? {
                type: 'text',
                text: typeof block.thinking === 'string' ? block.thinking : '',
                presentation: 'reasoning'
              }
            : (claudeContentBlocks([block])[0] ?? { type: 'text', text: '' })
      } else if (event.type === 'content_block_delta' && record(event.delta)) {
        const delta = event.delta
        const block = this.blocks[index]
        if (block?.type === 'text') {
          const text = delta.text ?? delta.thinking
          if (typeof text === 'string') {
            this.blocks[index] = { ...block, text: `${block.text}${text}` }
          }
        } else if (block?.type === 'tool-call' && typeof delta.partial_json === 'string') {
          const json = `${this.inputs.get(index) ?? ''}${delta.partial_json}`
          this.inputs.set(index, json)
          try {
            this.blocks[index] = { ...block, input: JSON.parse(json) }
          } catch {
            /* Partial JSON waits for its next delta. */
          }
        }
      } else {
        return null
      }
    } else if (frame.type === 'user' && message) {
      const blocks = claudeContentBlocks(message.content)
      if (!blocks.some((block) => block.type === 'tool-result')) {
        return null
      }
      return {
        id: typeof frame.uuid === 'string' ? frame.uuid : `${turnId}:result:${this.id}`,
        role: 'tool',
        blocks,
        timestamp: Date.now(),
        source: 'hook',
        turnId
      }
    } else {
      return null
    }
    if (!this.id || !this.blocks.length) {
      return null
    }
    return {
      id: this.id,
      role: 'assistant',
      blocks: this.blocks.filter(Boolean),
      timestamp: Date.now(),
      source: 'hook',
      turnId
    }
  }
}
