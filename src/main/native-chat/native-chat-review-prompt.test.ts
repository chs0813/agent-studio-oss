import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { NativeChatMessageQueue } from './native-chat-message-queue'

const cleanups: (() => void)[] = []
afterEach(() => {
  while (cleanups.length) {
    cleanups.pop()?.()
  }
})

/** Adapter tags exercise the shared queue contract; these are mocks, not live provider tests. */
describe.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'])(
  '%s prompt transport',
  (system) => {
    it('preserves review bytes, keeps ordinary normalization and rejects a changed replay', async () => {
      const send = vi.fn(async (_binding: NativeSessionBinding, _text: string) => ({
        turnId: 'native-turn'
      }))
      const adapter: NativeSessionAdapter = {
        capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
        resume: async () => ({ runtimeSessionId: 'runtime', messages: [] }),
        send,
        abort: async () => {},
        close: async () => {},
        onEvent: () => () => {}
      }
      const queue = new NativeChatMessageQueue({
        databasePath: ':memory:',
        adapters: new Map([[system, adapter]])
      })
      cleanups.push(() => queue.close())
      const binding = {
        agent: system,
        sessionId: 'review',
        managedAgentId: 'stable-test',
        cwd: '/workspace'
      }
      const review = {
        hostKey: 'local' as const,
        binding,
        idempotencyKey: 'review-prompt',
        text: '  Draft {{literal}}\n',
        preserveText: true
      }
      const original = queue.enqueueManagedRequest(review)
      expect(original.text).toBe(review.text)
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1))
      expect(send.mock.calls[0]?.[1]).toBe(review.text)
      expect(queue.enqueueManagedRequest(review)).toEqual(
        queue.findManagedRequest('stable-test', 'review-prompt')
      )
      expect(() => queue.enqueueManagedRequest({ ...review, text: review.text.trim() })).toThrow(
        'native_chat_queue_idempotency_conflict'
      )
      expect(() => queue.enqueue({ ...review, text: review.text.trim() })).toThrow(
        'native_chat_queue_idempotency_conflict'
      )
      const ordinary = queue.enqueue({
        ...review,
        binding: { ...binding, sessionId: 'ordinary' },
        idempotencyKey: 'ordinary',
        preserveText: false
      })
      expect(ordinary.text).toBe(review.text.trim())
      expect(() => queue.enqueue({ ...review, idempotencyKey: 'blank', text: ' \n ' })).toThrow(
        'native_chat_queue_invalid_submission'
      )
    })
  }
)
