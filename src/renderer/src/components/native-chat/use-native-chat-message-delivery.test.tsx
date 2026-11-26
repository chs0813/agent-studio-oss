// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { useNativeChatMessageDelivery } from './use-native-chat-message-delivery'

afterEach(cleanup)

it('does not release an unknown external turn just because history ends with an assistant reply', async () => {
  const original = Object.getOwnPropertyDescriptor(window, 'api')
  const history: NativeChatMessage[] = [
    {
      id: 'old-answer',
      role: 'assistant',
      blocks: [{ type: 'text', text: 'Previous answer' }],
      source: 'transcript',
      timestamp: 1
    }
  ]
  const resolveExternalUnknown = vi.fn().mockResolvedValue({ ok: true })
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      nativeChat: {
        readSession: vi.fn().mockResolvedValue({ messages: history }),
        resolveExternalUnknown
      }
    }
  })
  try {
    await act(async () => {
      renderHook(() =>
        useNativeChatMessageDelivery({
          binding: { agent: 'claude', sessionId: 'same-session' },
          queue: {
            error: null,
            isWorking: false,
            workingStartedAt: null,
            snapshot: {
              hostKey: 'local',
              binding: { agent: 'claude', sessionId: 'same-session' },
              items: [],
              blockedReason: 'external_unknown'
            }
          },
          session: {
            messages: history,
            agent: 'claude',
            sessionId: 'same-session',
            status: 'ready',
            hasMore: false,
            loadingEarlier: false,
            loadEarlier: () => {},
            readPhase: 'ready'
          },
          transcript: history,
          failedLaunchPromptIds: undefined,
          turnError: null,
          composerRef: { current: null }
        })
      )
    })
    expect(resolveExternalUnknown).not.toHaveBeenCalled()
  } finally {
    if (original) {
      Object.defineProperty(window, 'api', original)
    } else {
      Reflect.deleteProperty(window, 'api')
    }
  }
})
