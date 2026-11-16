// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { NativeChatContextUsage } from '../../../../shared/native-chat-context-usage'
import { useNativeChatContextState } from './use-native-chat-context-state'

afterEach(cleanup)

const usage: NativeChatContextUsage = {
  measurement: 'current_context',
  usedTokens: 100,
  contextWindowTokens: 1000,
  inputTokens: null,
  outputTokens: null,
  cachedInputTokens: null,
  providerExact: true,
  updatedAt: '2026-09-24T00:00:00.000Z'
}

describe('provider context presentation identity', () => {
  it('keeps usage when a compaction-only event arrives', () => {
    const { result } = renderHook(() => useNativeChatContextState('a'))
    act(() => result.current.receiveContext({ contextUsage: usage }))
    act(() =>
      result.current.receiveContext({
        contextCompaction: {
          status: 'in_progress',
          id: null,
          providerExact: true,
          updatedAt: usage.updatedAt
        }
      })
    )
    expect(result.current.contextUsage).toEqual(usage)
    expect(result.current.contextCompaction?.status).toBe('in_progress')
  })

  it('clears old context on switching and ignores late events from the previous source', () => {
    const { result, rerender } = renderHook(({ source }) => useNativeChatContextState(source), {
      initialProps: { source: 'a' }
    })
    const oldReceive = result.current.receiveContext
    act(() => oldReceive({ contextUsage: usage }))
    rerender({ source: 'b' })
    expect(result.current.contextUsage).toBeUndefined()
    act(() => oldReceive({ contextUsage: usage }))
    expect(result.current.contextUsage).toBeUndefined()
    act(() => result.current.receiveContext({ contextUsage: { ...usage, usedTokens: 200 } }))
    expect(result.current.contextUsage?.usedTokens).toBe(200)
  })
})
