import { describe, expect, it } from 'vitest'
import type { SetStateAction } from 'react'
import { createNativeChatMerger } from '../../../../shared/native-chat-merge'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type { ReadState } from './native-chat-live-session-types'
import { createNativeChatStreamFrameConsumer } from './native-chat-stream-frame-consumer'

const row = (id: string, role: NativeChatMessage['role'] = 'assistant'): NativeChatMessage => ({
  id,
  role,
  blocks: [{ type: 'text', text: id }],
  timestamp: 0,
  source: 'transcript'
})

function harness(limit: number) {
  let read: ReadState = { phase: 'loading' }
  let appended: NativeChatMessage[] = []
  let hasMore = false
  const apply = <T>(current: T, next: SetStateAction<T>): T =>
    typeof next === 'function' ? (next as (value: T) => T)(current) : next
  const consume = createNativeChatStreamFrameConsumer({
    agent: 'claude',
    active: () => true,
    onSnapshot: () => undefined,
    onPending: () => undefined,
    merger: createNativeChatMerger(),
    limitRef: { current: limit },
    advanceEpoch: () => undefined,
    lifecycle: {
      reset: () => undefined,
      replace: () => undefined,
      append: () => undefined,
      revision: () => 0,
      replaceFromPagination: () => undefined
    },
    receiveContext: () => undefined,
    setRead: (next) => (read = apply(read, next)),
    setAppended: (next) => (appended = apply(appended, next)),
    setHasMore: (next) => (hasMore = apply(hasMore, next)),
    setLoadingEarlier: () => undefined,
    setTurnError: () => undefined,
    setLiveProviderTurnId: () => undefined
  })
  // The view shows the read followed by the live list, deduped by id.
  const view = () => {
    const base = read.phase === 'ready' ? read.messages : []
    return [...new Set([...base, ...appended].map((message) => message.id))]
  }
  return { consume, view, hasMore: () => hasMore }
}

describe('native chat stream frames: bounded live window', () => {
  it('drops the old read with the trimmed live rows so no turn loses its prompt', () => {
    const { consume, view, hasMore } = harness(4)
    consume({ type: 'snapshot', messages: [row('old', 'user'), row('old-answer')], hasMore: false })
    consume({ type: 'appended', messages: [row('p1', 'user'), row('a1'), row('a2')] })
    consume({ type: 'appended', messages: [row('p2', 'user'), row('b1'), row('b2'), row('b3')] })
    expect(view()).toEqual(['p2', 'b1', 'b2', 'b3'])
    expect(hasMore()).toBe(true)
  })

  it('keeps the read when the live rows still fit the window', () => {
    const { consume, view } = harness(10)
    consume({ type: 'snapshot', messages: [row('old', 'user'), row('old-answer')], hasMore: false })
    consume({ type: 'appended', messages: [row('p1', 'user'), row('a1')] })
    expect(view()).toEqual(['old', 'old-answer', 'p1', 'a1'])
  })
})
