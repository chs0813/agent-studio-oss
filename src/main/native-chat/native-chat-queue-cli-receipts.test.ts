import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { NativeCliSessionAdapter } from '../native-session/native-cli-session'
import { GrokAcpSessionAdapter } from '../native-session/grok-acp'
import { FakeGrokChild } from '../native-session/grok-acp-protocol.fixture'
import { spawnNativeSessionProcess } from '../native-session/native-session-process'
import { NativeChatMessageQueue } from './native-chat-message-queue'

const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup()
  }
})

describe('production Claude CLI and Grok ACP receipts in the durable chat queue', () => {
  it.each(['claude', 'grok'] as const)(
    'drains consecutive %s turns without retaining a provisional external task',
    async (agent) => {
      let calls = 0
      const events: NativeSessionEvent[] = []
      const peer = new FakeGrokChild()
      const adapter =
        agent === 'claude'
          ? new NativeCliSessionAdapter('claude', {
              spawnProcess: () => {
                const id = `provider-turn-${++calls}`
                const frames = [
                  {
                    type: 'assistant',
                    session_id: 'stable-session',
                    uuid: id,
                    request_id: id,
                    message: { id, content: [{ type: 'text', text: `Reply ${calls}` }] }
                  },
                  { type: 'result', session_id: 'stable-session', uuid: id, request_id: id }
                ]
                return spawnNativeSessionProcess(
                  process.execPath,
                  [
                    '-e',
                    `process.stdout.write(${JSON.stringify(`${frames.map((frame) => JSON.stringify(frame)).join('\n')}\n`)})`
                  ],
                  { stdio: ['pipe', 'pipe', 'pipe'] }
                )
              }
            })
          : new GrokAcpSessionAdapter({
              command: 'fixture-grok',
              resolveSessionCwd: () => null,
              resolveSessionModel: () => 'grok-build',
              // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The controlled ACP peer supplies the stdin/stdout/stderr/kill members used by this test bridge.
              spawnProcess: () => peer as never
            })
      cleanups.push(() => adapter.close())
      adapter.onEvent((event) => events.push(event))
      const queue = new NativeChatMessageQueue({
        databasePath: ':memory:',
        adapters: new Map([[agent, adapter]]),
        validateAttachments: async () => []
      })
      cleanups.push(() => queue.close())
      const scope = {
        hostKey: 'local' as const,
        binding: {
          agent,
          sessionId: 'stable-session',
          managedAgentId: 'stable-agent',
          ...(agent === 'grok' ? { cwd: process.cwd(), model: 'grok-build' } : {})
        }
      }
      queue.enqueue({ ...scope, idempotencyKey: 'first', text: 'First request' })
      queue.enqueue({ ...scope, idempotencyKey: 'second', text: 'Second request' })

      await vi.waitFor(
        () => {
          expect(
            queue
              .list(scope)
              .items.map((item) => ({ status: item.status, errorCode: item.errorCode }))
          ).toEqual([
            { status: 'completed', errorCode: undefined },
            { status: 'completed', errorCode: undefined }
          ])
        },
        { timeout: 5000 }
      )
      expect(
        agent === 'claude'
          ? calls
          : peer.writes.filter((frame) => frame.method === 'session/prompt').length
      ).toBe(2)
      expect(queue.list(scope).blockedReason).toBeUndefined()
      const turnIds = queue.list(scope).items.map((item) => item.turnId)
      expect(new Set(turnIds).size).toBe(2)
      if (agent === 'claude') {
        expect(turnIds).toEqual(['provider-turn-1', 'provider-turn-2'])
      } else {
        for (const turnId of turnIds) {
          expect(turnId).toMatch(/^grok-acp:/)
        }
      }
      expect(
        new Set(events.flatMap((event) => (event.lifecycle ? [event.lifecycle.turnId] : [])))
      ).toEqual(new Set(turnIds))
    }
  )
})
