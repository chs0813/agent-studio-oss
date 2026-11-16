import type { Dispatch, SetStateAction } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { loadEarlierNativeChatPage } from './native-chat-earlier-page'
import { rememberCompactArchiveOffset } from './native-chat-compact-archive'
import type { ReadState } from './native-chat-live-session-types'
import type { NativeChatSessionTransport } from './native-chat-session-transport'

function message(id: string, presentation?: string): NativeChatMessage {
  return {
    id,
    role: presentation ? 'system' : 'user',
    blocks: [{ type: 'text', text: id, ...(presentation ? { presentation } : {}) }],
    timestamp: null,
    source: 'transcript'
  }
}

function pageArgs(args: {
  transport: NativeChatSessionTransport
  limit: { current: number }
  messages: NativeChatMessage[]
  setRead: Dispatch<SetStateAction<ReadState>>
  setHasMore: Dispatch<SetStateAction<boolean>>
}) {
  return {
    agent: 'claude' as const,
    sessionId: 'sess',
    transcriptPath: '/transcript.jsonl',
    transport: args.transport,
    hasMore: true,
    loadingEarlier: false,
    read: { phase: 'ready' as const, messages: args.messages },
    limit: args.limit,
    epoch: { current: 1 },
    enabled: { current: true },
    latestSessionId: { current: 'sess' },
    latestTransport: { current: args.transport },
    lifecycle: {
      reset: vi.fn(),
      replace: vi.fn(),
      append: vi.fn(),
      revision: () => 1,
      replaceFromPagination: vi.fn()
    },
    setRead: args.setRead,
    setHasMore: args.setHasMore,
    setLoadingEarlier: vi.fn()
  }
}

describe('loadEarlierNativeChatPage', () => {
  it('raises the limit when the window is not a compact archive', async () => {
    const readSession = vi
      .fn()
      .mockResolvedValue({ messages: [message('older'), message('current')] })
    const transport = { readSession, subscribe: () => () => undefined }
    const setRead = vi.fn()
    const setHasMore = vi.fn()
    const limit = { current: 300 }
    loadEarlierNativeChatPage(
      pageArgs({
        transport,
        limit,
        messages: [message('current')],
        setRead,
        setHasMore
      })
    )
    expect(readSession).toHaveBeenCalledWith('claude', 'sess', 500, '/transcript.jsonl', undefined)
    await Promise.resolve()
    expect(limit.current).toBe(500)
    expect(setRead).toHaveBeenCalledWith({
      phase: 'ready',
      messages: [message('older'), message('current')]
    })
  })

  it('reads the compact archive with beforeOffset and keeps the current window', async () => {
    const older = message('old-user')
    const boundary = message('boundary', 'compaction')
    const summary = message('summary', 'compact-summary')
    const readSession = vi.fn().mockResolvedValue({
      messages: [older],
      hasMore: false,
      beforeOffset: 0
    })
    const transport = { readSession, subscribe: () => () => undefined }
    const setRead = vi.fn()
    const setHasMore = vi.fn()
    const limit = { current: 300 }
    rememberCompactArchiveOffset(limit, 120)
    loadEarlierNativeChatPage(
      pageArgs({
        transport,
        limit,
        messages: [boundary, summary],
        setRead,
        setHasMore
      })
    )
    expect(readSession).toHaveBeenCalledWith('claude', 'sess', 200, '/transcript.jsonl', {
      beforeOffset: 120
    })
    await Promise.resolve()
    expect(limit.current).toBe(300)
    expect(setRead).toHaveBeenCalledWith({
      phase: 'ready',
      messages: [older, boundary, summary]
    })
    expect(setHasMore).toHaveBeenCalledWith(false)
  })
})
