import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentStatusIpcPayload } from '../../shared/agent-status-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { NativeChatQueueSnapshot } from '../../shared/native-chat-message-queue'
import { StudioActivityProjection } from './studio-activity-projection'
import {
  resetStudioStatusFlushForTests,
  scheduleStudioStatusFlush,
  STUDIO_STATUS_REFRESH_MS,
  subscribeStudioStatusFlush
} from './studio-status-refresh'

const since = '2026-10-30T12:00:00.000Z'
const agent: ManagedAgentInstance = {
  id: 'agent',
  system: 'codex',
  displayName: 'Codex',
  workspaceId: 'workspace',
  workspacePath: '/workspace',
  createdAt: since,
  lastOpenedAt: null,
  tabId: 'tab'
}

function hook(state: 'working' | 'done'): AgentStatusIpcPayload {
  return {
    prompt: '',
    paneKey: 'pane',
    tabId: 'tab',
    worktreeId: 'workspace',
    connectionId: null,
    receivedAt: Date.parse(since),
    stateStartedAt: Date.parse(since),
    agentType: 'codex',
    state
  }
}

beforeEach(() => {
  resetStudioStatusFlushForTests()
  vi.useFakeTimers()
})
afterEach(() => {
  resetStudioStatusFlushForTests()
  vi.useRealTimers()
})

it('reuses one read for both consumers and skips unrelated rooms and the queue', async () => {
  const repository = new RoomV2Repository(':memory:')
  const memberReads: string[] = []
  const roomReads = { count: 0 }
  const listMembers = repository.listMembers.bind(repository)
  const listRooms = repository.listRooms.bind(repository)
  repository.listMembers = (roomId) => {
    memberReads.push(roomId)
    return listMembers(roomId)
  }
  repository.listRooms = () => {
    roomReads.count += 1
    return listRooms()
  }
  try {
    for (const id of ['room-a', 'room-b']) {
      repository.createRoom({
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        kind: 'group',
        title: id,
        status: 'active',
        defaultPolicy: 'mention_only',
        createdBy: { kind: 'operator', id: 'operator' },
        createdAt: since,
        updatedAt: since
      })
      repository.putMember({
        schemaVersion: 2,
        roomId: id,
        agentId: agent.id,
        role: 'member',
        status: 'active',
        joinedAt: since
      })
    }
    repository.appendEvent({
      schemaVersion: 2,
      id: 'request',
      roomId: 'room-a',
      idempotencyKey: 'request',
      type: 'message',
      actor: { kind: 'agent', id: agent.id },
      correlationId: 'request',
      body: 'approve',
      createdAt: since
    })
    const queued = {
      agentId: agent.id,
      state: 'queued' as const,
      since,
      where: {
        kind: 'session' as const,
        sessionId: 'private',
        title: '',
        binding: { agent: 'codex' as const, sessionId: 'private', managedAgentId: agent.id }
      }
    }
    const queue = vi.fn(() => [queued])
    const hooks = vi.fn(() => [hook('working')])
    const projection = new StudioActivityProjection()
    projection.collect({ rooms: repository, agents: [agent], queue: [queued], hooks: [] }, null)
    memberReads.length = 0
    roomReads.count = 0
    const delivery = repository.putDelivery({
      schemaVersion: 2,
      id: 'delivery-1',
      roomId: 'room-a',
      eventId: 'request',
      agentId: agent.id,
      attemptId: 'attempt-1',
      status: 'held',
      reason: 'approval_pending',
      updatedAt: since
    })
    repository.putAttentionItem({
      schemaVersion: 2,
      id: 'attention-1',
      roomId: 'room-a',
      source: { kind: 'delivery', id: delivery.id },
      category: 'approval_required',
      status: 'open',
      createdAt: since,
      updatedAt: since
    })
    const seen: string[] = []
    subscribeStudioStatusFlush((reasons) => {
      const load = { rooms: repository, agents: [agent], queue, hooks }
      const first = projection.collect(load, reasons)
      const second = projection.collect(load, reasons)
      expect(second).toBe(first)
      seen.push(first.map((item) => `${item.where.kind}:${item.state}`).join(','))
    })
    scheduleStudioStatusFlush({ roomId: 'room-a' })
    await vi.advanceTimersByTimeAsync(100)
    scheduleStudioStatusFlush('hooks')
    hooks.mockReturnValue([hook('done')])
    await vi.advanceTimersByTimeAsync(STUDIO_STATUS_REFRESH_MS - 100)
    expect(seen).toEqual(['room:attention,session:queued,terminal:done'])
    expect(memberReads).toEqual(['room-a'])
    expect(queue).not.toHaveBeenCalled()
    const roomsBeforeHook = roomReads.count
    memberReads.length = 0
    hooks.mockClear()
    scheduleStudioStatusFlush('hooks')
    await vi.advanceTimersByTimeAsync(STUDIO_STATUS_REFRESH_MS)
    expect(seen[1]).toBe('room:attention,session:queued,terminal:done')
    expect(roomReads.count).toBe(roomsBeforeHook)
    expect(memberReads).toEqual([])
    expect(queue).not.toHaveBeenCalled()
    expect(hooks).toHaveBeenCalledTimes(1)
  } finally {
    repository.close()
  }
})

it('replaces one queue scope from its snapshot and leaves the other handler untouched', () => {
  const other: ManagedAgentInstance = { ...agent, id: 'other' }
  const queued = {
    agentId: agent.id,
    state: 'queued' as const,
    since,
    where: {
      kind: 'session' as const,
      sessionId: 'private',
      title: '',
      binding: { agent: 'codex' as const, sessionId: 'private', managedAgentId: agent.id }
    }
  }
  const otherRow = {
    ...queued,
    agentId: other.id,
    where: {
      ...queued.where,
      sessionId: 'other-session',
      binding: { agent: 'codex' as const, sessionId: 'other-session', managedAgentId: other.id }
    }
  }
  const snapshot: NativeChatQueueSnapshot = {
    hostKey: 'local',
    binding: queued.where.binding,
    items: [
      {
        id: 'item',
        idempotencyKey: 'item',
        hostKey: 'local',
        binding: queued.where.binding,
        status: 'working',
        text: 'secret prompt',
        createdAt: since,
        updatedAt: since
      }
    ]
  }
  const queue = vi.fn(() => [queued, otherRow])
  const load = { rooms: null, agents: [agent, other], queue, hooks: () => [] }
  const left = new StudioActivityProjection()
  const right = new StudioActivityProjection()
  left.collect(load, null)
  right.collect(load, null)
  queue.mockClear()
  left.noteQueue(snapshot)
  const reasons = left.takeReasons()
  const updated = left.collect(load, reasons)
  const untouched = right.collect(load, right.takeReasons())
  expect(queue).not.toHaveBeenCalled()
  expect(updated.find((item) => item.agentId === agent.id)?.state).toBe('working')
  expect(updated.find((item) => item.agentId === other.id)?.state).toBe('queued')
  expect(untouched.find((item) => item.agentId === agent.id)?.state).toBe('queued')
  expect(JSON.stringify(updated)).not.toContain('secret prompt')
})
