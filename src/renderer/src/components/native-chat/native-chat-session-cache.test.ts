import { beforeEach, describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import {
  appendNativeChatSessionCache,
  clearNativeChatSessionCache,
  getNativeChatSessionCache,
  nativeChatSessionCacheSizeForTests,
  replaceNativeChatSessionCache
} from './native-chat-session-cache'

function message(id: string): NativeChatMessage {
  return {
    id,
    role: 'assistant',
    blocks: [{ type: 'text', text: id }],
    timestamp: 1,
    source: 'transcript'
  }
}

const identity = { agent: 'claude', sessionId: 'session-1' }

describe('native chat session cache', () => {
  beforeEach(() => clearNativeChatSessionCache())

  it('returns a warm session immediately and preserves a wider page', () => {
    replaceNativeChatSessionCache(identity, {
      messages: [message('1'), message('2'), message('3')],
      hasMore: true,
      limit: 3
    })
    const entry = replaceNativeChatSessionCache(identity, {
      messages: [message('3'), message('4')],
      hasMore: false,
      limit: 2
    })

    expect(entry.messages.map((item) => item.id)).toEqual(['1', '2', '3', '4'])
    expect(entry.hasMore).toBe(true)
    expect(getNativeChatSessionCache(identity)?.messages).toBe(entry.messages)
  })

  it('merges live events into the cached history and deduplicates ids', () => {
    replaceNativeChatSessionCache(identity, {
      messages: [message('1')],
      hasMore: false,
      limit: 300
    })
    appendNativeChatSessionCache(identity, [message('2'), message('2')])

    expect(getNativeChatSessionCache(identity)?.messages.map((item) => item.id)).toEqual(['1', '2'])
  })

  it('keeps the cache bounded by session count', () => {
    for (let index = 0; index < 40; index += 1) {
      replaceNativeChatSessionCache(
        { agent: 'claude', sessionId: `session-${index}` },
        { messages: [message(String(index))], hasMore: false, limit: 1 }
      )
    }
    expect(nativeChatSessionCacheSizeForTests()).toBe(32)
  })
})
