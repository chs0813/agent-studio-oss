import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'

const { handle, fail } = vi.hoisted(() => ({ handle: vi.fn(), fail: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle } }))
vi.mock('../native-session/native-session-diagnostics', () => ({
  startNativeSessionOperationSpan: () => ({ setAttribute: vi.fn(), fail, end: vi.fn() })
}))

import { registerNativeChatSendHandlers } from './native-chat-send-handlers'
import { setTrustedBrowserRendererWebContentsId } from './browser-renderer-trust'

function setup(launchModel = 'agent-gateway-auto', agent = 'grok') {
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    resume: vi.fn().mockResolvedValue({ runtimeSessionId: 'provider-session-1', messages: [] }),
    send: vi.fn().mockResolvedValue(undefined),
    abort: vi.fn().mockResolvedValue(undefined),
    onEvent: () => () => {},
    close: vi.fn().mockResolvedValue(undefined)
  }
  const item: NativeChatQueueItem = {
    hostKey: 'local',
    binding: { agent: 'grok', sessionId: 'provider-session-1' },
    id: 'queue-1',
    idempotencyKey: 'request-1',
    text: 'continue',
    status: 'queued',
    createdAt: '2026-09-24',
    updatedAt: '2026-09-24'
  }
  const queue = {
    enqueue: vi.fn().mockReturnValue(item),
    list: vi.fn(),
    cancelQueued: vi.fn(),
    retryFailed: vi.fn(),
    resolveUnknown: vi.fn().mockReturnValue({ ...item, status: 'completed' }),
    resolveExternalUnknown: vi.fn(),
    reviewExternalUnknown: vi.fn().mockResolvedValue('unverifiable'),
    abortActive: vi.fn(),
    recoverQuota: vi.fn().mockResolvedValue(false),
    previewQuotaRecovery: vi.fn().mockResolvedValue({ items: [] }),
    steerQueued: vi.fn()
  }
  registerNativeChatSendHandlers(
    new Map([[agent, adapter]]),
    {
      getManagedAgentInstances: () => [{ id: 'managed-1', system: 'grok', launchModel }]
    },
    queue
  )
  const send = handle.mock.calls.find(([channel]) => channel === 'nativeChat:send')?.[1]
  expect(send).toBeTypeOf('function')
  return { adapter, send, queue }
}

const request = {
  agent: 'grok',
  sessionId: 'provider-session-1',
  managedAgentId: 'managed-1',
  cwd: '/test/workspace',
  text: 'continue'
}

it('trust-checks external execution review and awaits the final host recheck', async () => {
  const { queue } = setup()
  const review = handle.mock.calls.find(
    ([channel]) => channel === 'nativeChat:reviewExternalUnknown'
  )?.[1]
  const resolve = handle.mock.calls.find(
    ([channel]) => channel === 'nativeChat:resolveExternalUnknown'
  )?.[1]
  const frame = {}
  const sender = {
    id: 42,
    mainFrame: frame,
    isDestroyed: () => false,
    getType: () => 'window',
    getURL: () => 'file:///studio/index.html'
  }
  setTrustedBrowserRendererWebContentsId(42)
  try {
    expect(() => review({ sender, senderFrame: {} }, request)).toThrow('ipc_untrusted_renderer')
    expect(queue.reviewExternalUnknown).not.toHaveBeenCalled()
    expect(await review({ sender, senderFrame: frame }, request)).toBe('unverifiable')
    queue.resolveExternalUnknown.mockRejectedValueOnce(
      new Error('native_chat_external_execution_changed')
    )
    expect(await resolve({ sender, senderFrame: frame }, request)).toEqual({
      ok: false,
      error: 'native_chat_external_execution_changed'
    })
  } finally {
    setTrustedBrowserRendererWebContentsId(null)
  }
})

describe('Studio binding model admission at the send consumer', () => {
  beforeEach(() => {
    handle.mockClear()
    fail.mockClear()
  })

  it('delivers an explicit Gateway auto selection without reverting to a stored fixed model', async () => {
    const { adapter, send, queue } = setup('grok-4.6')
    expect(await send({}, { ...request, model: 'agent-gateway-auto' })).toEqual({
      ok: true,
      queueItemId: 'queue-1',
      queueStatus: 'queued'
    })
    expect(adapter.send).not.toHaveBeenCalled()
    expect(queue.enqueue).toHaveBeenCalledExactlyOnceWith({
      hostKey: 'local',
      attachments: [],
      idempotencyKey: expect.any(String),
      binding: {
        agent: 'grok',
        sessionId: request.sessionId,
        managedAgentId: request.managedAgentId,
        cwd: request.cwd,
        model: 'agent-gateway-auto'
      },
      text: request.text
    })
  })

  it.each([undefined, null])(
    'leaves the model to the native session when none is selected: %s',
    async (model) => {
      const { send, queue } = setup()
      expect(await send({}, { ...request, model })).toMatchObject({
        ok: true,
        queueStatus: 'queued'
      })
      expect(queue.enqueue).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          binding: expect.not.objectContaining({ model: expect.anything() }),
          text: request.text
        })
      )
    }
  )

  it.each([
    { agent: 'claude', model: 'agent-gateway-auto' },
    { agent: 'codex', model: 'gpt-6-luna' },
    { agent: 'grok', model: 'agent-gateway-auto' },
    { agent: 'hermes', model: 'MiniMax-M3' },
    { agent: 'openclaw', model: 'agentgateway/agent-gateway-auto' }
  ])(
    'forwards the configured native $agent model identifier without a Studio allowlist',
    async ({ agent, model }) => {
      const { send, queue, adapter } = setup('agent-gateway-auto', agent)
      const effort = agent === 'codex' ? 'high' : undefined
      expect(await send({}, { ...request, agent, model, effort })).toMatchObject({
        ok: true,
        queueStatus: 'queued'
      })
      expect(queue.enqueue).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          binding: expect.objectContaining({ agent, model, ...(effort ? { effort } : {}) })
        })
      )
      expect(adapter.resume).not.toHaveBeenCalled()
      expect(adapter.send).not.toHaveBeenCalled()
      expect(fail).not.toHaveBeenCalled()
    }
  )

  it('reports rejection without retrying or changing models', async () => {
    const { adapter, send, queue } = setup()
    queue.enqueue.mockImplementation(() => {
      throw new Error('queue unavailable')
    })
    expect(await send({}, { ...request, model: 'agent-gateway-auto' })).toEqual({
      ok: false,
      error: 'queue unavailable'
    })
    expect(adapter.send).not.toHaveBeenCalled()
    expect(queue.enqueue).toHaveBeenCalledTimes(1)
    expect(fail).toHaveBeenCalledWith('native_chat_send_failed')
  })

  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'])(
    'retains the %s Room source identity in queued sends and queue reads',
    async (agent) => {
      const { send, queue } = setup('agent-gateway-auto', agent)
      const binding = { ...request, agent, sourceSessionId: 'private-parent' }
      expect(await send({}, binding)).toMatchObject({ ok: true })
      expect(queue.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          binding: expect.objectContaining({ agent, sourceSessionId: 'private-parent' })
        })
      )
      const getQueue = handle.mock.calls.find(([channel]) => channel === 'nativeChat:getQueue')?.[1]
      expect(getQueue).toBeTypeOf('function')
      getQueue({}, binding)
      expect(queue.list).toHaveBeenCalledWith({
        hostKey: 'local',
        binding: expect.objectContaining({ agent, sourceSessionId: 'private-parent' })
      })
    }
  )

  it('only accepts a bounded unknown-state resolution for the selected session', async () => {
    const { queue } = setup()
    const resolve = handle.mock.calls.find(
      ([channel]) => channel === 'nativeChat:resolveUnknown'
    )?.[1]
    expect(resolve).toBeTypeOf('function')
    expect(await resolve({}, { ...request, itemId: 'queue-1', resolution: 'retry' })).toEqual({
      ok: false,
      error: 'native_chat_queue_invalid_resolution'
    })
    expect(queue.resolveUnknown).not.toHaveBeenCalled()
    expect(
      await resolve({}, { ...request, itemId: 'queue-1', resolution: 'completed' })
    ).toMatchObject({
      ok: true,
      queueStatus: 'completed'
    })
    expect(queue.resolveUnknown).toHaveBeenCalledWith(
      {
        hostKey: 'local',
        binding: expect.objectContaining({ agent: 'grok', sessionId: request.sessionId })
      },
      'queue-1',
      'completed'
    )
  })

  it('does not report success when the provider is absent', async () => {
    const { adapter, send } = setup()
    const result = await send({}, { ...request, agent: 'hermes' })
    expect(result.ok).toBe(false)
    expect(adapter.send).not.toHaveBeenCalled()
  })

  it('uses the bridge object shape when reading attachment capabilities', async () => {
    const { adapter } = setup()
    Object.defineProperty(adapter, 'attachmentInput', {
      value: {
        image: 'provider_content',
        file: 'local_path_reference',
        directory: 'local_path_reference'
      }
    })
    const read = handle.mock.calls.find(
      ([channel]) => channel === 'nativeChat:getAttachmentInput'
    )?.[1]
    expect(await read({}, { agent: 'grok' })).toEqual(adapter.attachmentInput)
    expect(await read({}, { agent: 'hermes' })).toEqual({
      image: 'none',
      file: 'none',
      directory: 'none'
    })
  })

  it('preserves client request identity and rejects malformed attachments before enqueue', async () => {
    const { send, queue } = setup()
    await send({}, { ...request, clientRequestId: 'same-request' })
    expect(queue.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: 'same-request' })
    )
    queue.enqueue.mockClear()
    expect(
      await send(
        {},
        {
          ...request,
          attachments: [{ kind: 'image', path: 'relative.png', mimeType: 'image/png' }]
        }
      )
    ).toMatchObject({ ok: false })
    expect(queue.enqueue).not.toHaveBeenCalled()
  })
})
