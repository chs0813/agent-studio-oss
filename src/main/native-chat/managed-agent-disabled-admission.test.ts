import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createNativeAdapter } from '../native-session/native-session-adapter.fixture'
import { studioDiagnosticRef } from '../observability/studio-diagnostic-fields'
import { admitNativeChatSend } from './native-chat-send-admission'

const diagnosticSpan = vi.hoisted(() => ({
  setAttribute: vi.fn(),
  fail: vi.fn(),
  end: vi.fn()
}))

vi.mock('../native-session/native-session-diagnostics', () => ({
  startNativeSessionOperationSpan: () => diagnosticSpan
}))

beforeEach(() => {
  diagnosticSpan.setAttribute.mockReset()
  diagnosticSpan.fail.mockReset()
  diagnosticSpan.end.mockReset()
})

describe('disabled Agent native admission', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    'rejects new %s sends, and admits the same binding after re-enable',
    async (system) => {
      const { adapter } = createNativeAdapter()
      let disabled = true
      const enqueue = vi.fn(() => {
        throw new Error('reached_queue')
      })
      const request = {
        binding: { agent: system, sessionId: 'existing-thread', managedAgentId: 'existing' },
        text: 'Reply OK'
      }
      const deps = {
        adapters: new Map([[system, adapter]]),
        store: {
          getManagedAgentInstances: () => [
            {
              id: 'existing',
              system,
              disabled,
              providerSessionLifecycle: 'durable'
            }
          ]
        },
        enqueue
      }
      expect(await admitNativeChatSend(request, deps)).toEqual({
        ok: false,
        error: 'managed_agent_disabled'
      })
      expect(enqueue).not.toHaveBeenCalled()
      expect(adapter.send).not.toHaveBeenCalled()
      disabled = false
      expect(await admitNativeChatSend(request, deps)).toEqual({
        ok: false,
        error: 'reached_queue'
      })
      expect(enqueue).toHaveBeenCalledOnce()
    }
  )

  it('records only a hashed queue reference after admission', async () => {
    const { adapter } = createNativeAdapter()
    const item = {
      hostKey: 'local' as const,
      binding: { agent: 'hermes' as const, sessionId: 'existing-thread' },
      id: 'private-queue-id',
      idempotencyKey: 'request-1',
      text: 'Reply OK',
      status: 'queued' as const,
      createdAt: '2026-10-17T00:00:00.000Z',
      updatedAt: '2026-10-17T00:00:00.000Z'
    }

    await expect(
      admitNativeChatSend(
        { binding: item.binding, text: item.text, clientRequestId: item.idempotencyKey },
        { adapters: new Map([['hermes', adapter]]), enqueue: () => item }
      )
    ).resolves.toEqual({ ok: true, queueItemId: item.id, queueStatus: 'queued' })
    expect(diagnosticSpan.setAttribute).toHaveBeenCalledWith(
      'queue_ref',
      studioDiagnosticRef(item.id)
    )
    expect(JSON.stringify(diagnosticSpan.setAttribute.mock.calls)).not.toContain(item.id)
  })
})
