import { afterEach, expect, it, vi } from 'vitest'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import {
  NativeChatMessageQueueStore,
  nativeChatQueueScopeKey
} from './native-chat-message-queue-store'
import { NativeChatFolderWaiters } from './native-chat-folder-lock'
import { drainNativeChatQueue } from './native-chat-queue-drain'
import { setNativeChatTurnAdmission } from './native-chat-turn-admission'
import { steerNativeQueueItem } from './native-chat-message-queue-interruption'

const NOW = '2026-11-08T12:00:00.000Z'
const stores: NativeChatMessageQueueStore[] = []
afterEach(() => {
  setNativeChatTurnAdmission(null)
  for (const store of stores.splice(0)) {
    store.close()
  }
})

function queued(
  origin?: NativeChatQueueItem['origin'],
  existing?: NativeChatMessageQueueStore,
  id = 'item-a'
): {
  store: NativeChatMessageQueueStore
  item: NativeChatQueueItem
} {
  const store = existing ?? new NativeChatMessageQueueStore(':memory:')
  if (!existing) {
    stores.push(store)
  }
  const item: NativeChatQueueItem = {
    hostKey: 'local',
    binding: { agent: 'claude', sessionId: 'session-a', managedAgentId: 'agent-a', cwd: '/work' },
    id,
    idempotencyKey: id,
    text: 'question',
    ...(origin ? { origin } : {}),
    status: 'queued',
    createdAt: NOW,
    updatedAt: NOW
  }
  store.insert(nativeChatQueueScopeKey(item), item)
  return { store, item }
}

async function drain(store: NativeChatMessageQueueStore, item: NativeChatQueueItem) {
  const dispatch = vi.fn(async (_item: NativeChatQueueItem) => {})
  await drainNativeChatQueue(nativeChatQueueScopeKey(item), {
    store,
    adapters: new Map(),
    now: () => new Date(NOW),
    onChange: () => {},
    folderWaiters: new NativeChatFolderWaiters(),
    isClosed: () => false,
    requestDrain: () => {},
    dispatch
  })
  return dispatch
}

const request = {
  kind: 'agent_direct' as const,
  fromAgentId: 'from',
  fromName: 'From',
  dmId: 'dm-1',
  direction: 'request' as const
}

it('keeps a refused Agent-to-Agent request queued and charges nothing', async () => {
  const { store, item } = queued(request)
  const start = vi.fn()
  setNativeChatTurnAdmission({ canStart: () => false, start })
  expect(await drain(store, item)).not.toHaveBeenCalled()
  expect(store.get(item.id)?.status).toBe('queued')
  expect(start).not.toHaveBeenCalled()
  setNativeChatTurnAdmission({ canStart: () => true, start })
  expect(await drain(store, item)).toHaveBeenCalledOnce()
  expect(start).toHaveBeenCalledOnce()
})

it('holds a reply that wakes its sender under the same budget as a request', async () => {
  const { store, item } = queued({ ...request, direction: 'reply' })
  const start = vi.fn()
  setNativeChatTurnAdmission({ canStart: () => false, start })
  expect(await drain(store, item)).not.toHaveBeenCalled()
  expect(store.get(item.id)?.status).toBe('queued')
  setNativeChatTurnAdmission({ canStart: () => true, start })
  expect(await drain(store, item)).toHaveBeenCalledOnce()
  expect(start).toHaveBeenCalledOnce()
})

it("lets the user's own message go ahead of a refused Agent request in the same session", async () => {
  const { store, item } = queued(request)
  const { item: own } = queued(undefined, store, 'item-b')
  setNativeChatTurnAdmission({ canStart: () => false, start: vi.fn() })
  const dispatch = await drain(store, item)
  expect(dispatch).toHaveBeenCalledOnce()
  expect(dispatch.mock.calls[0]?.[0]).toMatchObject({ id: own.id })
  expect(store.get(item.id)?.status).toBe('queued')
})

it("never asks the budget for the user's own chat", async () => {
  const { store, item } = queued()
  const canStart = vi.fn(() => false)
  setNativeChatTurnAdmission({ canStart, start: vi.fn() })
  expect(await drain(store, item)).toHaveBeenCalledOnce()
  expect(canStart).not.toHaveBeenCalled()
})

it('sends a refused Agent request once the person steers it, without asking the budget', async () => {
  const { store, item } = queued(request)
  const canStart = vi.fn(() => false)
  const start = vi.fn()
  setNativeChatTurnAdmission({ canStart, start })
  const deps = {
    store,
    adapters: new Map(),
    emit: () => {},
    requestDrain: () => {}
  }
  await steerNativeQueueItem(deps, item, item.id)
  expect(store.get(item.id)?.operatorAdmitted).toBe(true)
  const dispatch = await drain(store, item)
  expect(dispatch).toHaveBeenCalledOnce()
  expect(canStart).not.toHaveBeenCalled()
  expect(start).not.toHaveBeenCalled()
})
