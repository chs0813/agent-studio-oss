import { expect, it, vi } from 'vitest'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { directMessageCapability } from './studio-direct-message-capabilities'
import { readNativeQueueFinal } from '../native-chat/native-chat-queue-final'
import {
  NativeChatMessageQueueStore,
  nativeChatQueueScopeKey
} from '../native-chat/native-chat-message-queue-store'

async function readDirectMessageFinal(item: NativeChatQueueItem, adapter: NativeSessionAdapter) {
  const store = new NativeChatMessageQueueStore(':memory:')
  store.insert(nativeChatQueueScopeKey(item), item)
  try {
    const current = store.get(item.id)
    if (!current) {
      throw new Error('fixture_missing')
    }
    const result = await readNativeQueueFinal(
      {
        store,
        adapters: new Map([[item.binding.agent, adapter]]),
        now: () => new Date(),
        isClosed: () => false,
        emit: () => {},
        requestDrain: () => {}
      },
      current
    )
    expect(store.get(item.id)?.finalMessageId).toBe(result.messageId)
    return result.reply
  } finally {
    store.close()
  }
}

function adapter(): NativeSessionAdapter {
  return {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    resume: vi.fn(),
    send: vi.fn(),
    abort: vi.fn(),
    close: vi.fn(),
    onEvent: () => () => {},
    sendWithReceipt: vi.fn(),
    verifyDurableTurn: vi.fn(async () => ({ messageId: 'final', reply: 'exact' })),
    readHistory: vi.fn<NonNullable<NativeSessionAdapter['readHistory']>>(async () => [
      {
        id: 'final',
        role: 'assistant',
        turnId: 'turn',
        phase: 'final_answer',
        source: 'hook',
        timestamp: null,
        blocks: [{ type: 'text', text: 'history final' }]
      }
    ])
  }
}
const item: NativeChatQueueItem = {
  id: 'queue',
  idempotencyKey: 'key',
  hostKey: 'local',
  binding: { agent: 'codex', sessionId: 'session' },
  text: 'request',
  status: 'completed',
  turnId: 'turn',
  finalMessageId: 'final',
  createdAt: '2026-10-31T00:00:00Z',
  updatedAt: '2026-10-31T00:00:00Z'
}

it.each(['claude', 'codex', 'hermes', 'grok', 'antigravity', 'workbuddy'])(
  '%s requires its explicit exact-final adapter contract',
  (system) => {
    expect(directMessageCapability(system, adapter())).toEqual({ supported: true })
    expect(
      directMessageCapability(system, { ...adapter(), sendWithReceipt: undefined }).supported
    ).toBe(false)
    expect(
      directMessageCapability(system, {
        ...adapter(),
        verifyDurableTurn: undefined,
        readHistory: undefined
      }).supported
    ).toBe(false)
  }
)

it.each(['openclaw', 'opencode', 'other'])(
  'does not claim %s thread support outside the managed scope',
  (system) => {
    expect(directMessageCapability(system, adapter())).toEqual({
      supported: false,
      reason: 'studio_dm_system_out_of_scope'
    })
  }
)

it('requires the exact original final and rejects a failure, commentary, or another turn', async () => {
  expect(await readDirectMessageFinal(item, adapter())).toBe('exact')
  await expect(
    readDirectMessageFinal({ ...item, finalMessageId: 'wrong' }, adapter())
  ).rejects.toThrow('unverifiable')
  await expect(
    readDirectMessageFinal(item, {
      ...adapter(),
      verifyDurableTurn: async () => ({
        reply: 'failed',
        messageId: 'final',
        terminalFailure: true
      })
    })
  ).rejects.toThrow('unverifiable')
  const history = { ...adapter(), verifyDurableTurn: undefined }
  expect(await readDirectMessageFinal(item, history)).toBe('history final')
  await expect(readDirectMessageFinal({ ...item, turnId: 'another' }, history)).rejects.toThrow(
    'unverifiable'
  )
  await expect(readDirectMessageFinal({ ...item, status: 'unknown' }, history)).rejects.toThrow(
    'unverifiable'
  )
})

it('uses exact ACP history when the Hermes profile exposes a non-durable receipt method', async () => {
  const acp = {
    ...adapter(),
    exactSessionTurn: true as const,
    verifyDurableTurn: vi.fn(async () => null)
  }
  expect(await readDirectMessageFinal(item, acp)).toBe('history final')
  expect(acp.verifyDurableTurn).not.toHaveBeenCalled()
})

it('persists an adapter-confirmed final id for a previously completed provider or ACP turn', async () => {
  expect(await readDirectMessageFinal({ ...item, finalMessageId: undefined }, adapter())).toBe(
    'exact'
  )
  expect(
    await readDirectMessageFinal(
      { ...item, finalMessageId: undefined },
      { ...adapter(), verifyDurableTurn: undefined }
    )
  ).toBe('history final')
})
