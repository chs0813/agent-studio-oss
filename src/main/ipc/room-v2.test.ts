import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { RoomV2Repository } from '../room-v2/room-v2-repository'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  webContents: { fromId: vi.fn() }
}))

vi.mock('./browser-renderer-trust', () => ({
  requireTrustedBrowserRenderer: vi.fn()
}))

type Handler = (event: unknown, args?: unknown) => unknown

const NOW = '2026-08-29T12:00:00.000+08:00'
const managedAgents: ManagedAgentInstance[] = [
  {
    id: 'agent-codex',
    system: 'codex',
    displayName: 'Codex',
    workspaceId: 'workspace-codex',
    workspacePath: '/tmp/codex',
    createdAt: NOW,
    lastOpenedAt: NOW,
    tabId: 'tab-codex'
  }
]
const operatorGrant = {
  grantId: 'grant-1',
  roomId: 'room-1',
  subjectAgentId: 'agent-codex',
  issuedBy: 'studio:local-user',
  issuedAt: NOW,
  status: 'active' as const,
  maxRoundTrips: 1,
  remainingRoundTrips: 1
}
const grantBoundary = {
  listOperatorGrants: vi.fn(() => []),
  issueOperatorGrant: vi.fn(() => operatorGrant),
  revokeOperatorGrant: vi.fn(() => ({ ...operatorGrant, status: 'revoked' as const })),
  revokeOperatorGrantsForMember: vi.fn(),
  syncDiscussionGrants: vi.fn()
}

describe('Room v2 IPC contract', () => {
  let repository: RoomV2Repository

  beforeEach(() => {
    vi.clearAllMocks()
    repository = new RoomV2Repository(':memory:')
  })

  afterEach(() => repository.close())

  it('exposes durable product operations without dispatching an Agent', async () => {
    const electron = await import('electron')
    const { registerRoomV2Handlers } = await import('./room-v2')
    const store = { getManagedAgentInstances: vi.fn(() => managedAgents) }
    const deliver = vi.fn()
    registerRoomV2Handlers(store as never, {
      repository,
      getStatus: () => ({ ready: true, legacyImport: null, errorCode: null }),
      deliver,
      ...grantBoundary
    })

    const handler = (channel: string): Handler => {
      const registered = vi
        .mocked(electron.ipcMain.handle)
        .mock.calls.find((call) => call[0] === channel)?.[1]
      expect(registered).toBeTypeOf('function')
      return registered as Handler
    }

    // Workflow management has no renderer consumer in Room.
    for (const channel of ['roomV2:listWorkflowAttention', 'roomV2:decideWorkflowApproval']) {
      expect(electron.ipcMain.handle).not.toHaveBeenCalledWith(channel, expect.any(Function))
    }
    expect(electron.ipcMain.handle).toHaveBeenCalledTimes(53)
    for (const channel of [
      'studioApprovals:closeReview',
      'studioModelTiers:savedModel',
      'studioApprovals:claudeAiConnectorGrant',
      'roomV2:previewQuotaRecovery',
      'roomV2:resumeQuotaDelivery',
      'roomV2:findSessionLocation',
      'studioModelTiers:effect'
    ]) {
      expect(electron.ipcMain.handle).toHaveBeenCalledWith(channel, expect.any(Function))
    }
    // Only a moderator's reply to Studio's memo request can be approved.
    await expect(async () =>
      handler('roomV2:approveDecisionMemo')({}, { roomId: 'room', eventId: 'memo' })
    ).rejects.toThrow('room_decision_memo_not_found')
    expect(await handler('roomV2:getStatus')({})).toMatchObject({ ready: true })
    expect(await handler('roomV2:listRooms')({}, {})).toEqual([])

    const created = (await handler('roomV2:createRoom')(
      {},
      {
        title: 'Release room',
        goal: 'Ship safely',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['agent-codex'],
        idempotencyKey: 'create-release-room'
      }
    )) as { room: { id: string } }
    const roomId = created.room.id
    expect(store.getManagedAgentInstances).toHaveBeenCalled()
    expect(await handler('roomV2:getRoom')({}, { roomId })).toMatchObject({
      room: { id: roomId, title: 'Release room' },
      members: [{ agentId: 'agent-codex' }]
    })
    await handler('roomV2:issueGrant')(
      {},
      {
        roomId,
        agentId: 'agent-codex',
        maxRoundTrips: 1,
        idempotencyKey: 'grant-agent-codex'
      }
    )
    expect(grantBoundary.issueOperatorGrant).toHaveBeenCalledWith({
      roomId,
      agentId: 'agent-codex',
      maxRoundTrips: 1,
      idempotencyKey: 'grant-agent-codex'
    })
    expect(() =>
      handler('roomV2:issueGrant')(
        {},
        {
          roomId,
          agentId: 'agent-codex',
          maxRoundTrips: 1,
          idempotencyKey: 'forged-grant',
          issuedBy: 'agent-codex'
        }
      )
    ).toThrow()
    await handler('roomV2:listGrants')({}, { roomId })
    expect(grantBoundary.listOperatorGrants).toHaveBeenCalledWith(roomId)
    await handler('roomV2:revokeGrant')({}, { roomId, grantId: 'grant-1' })
    expect(grantBoundary.revokeOperatorGrant).toHaveBeenCalledWith({
      roomId,
      grantId: 'grant-1'
    })

    const message = (await handler('roomV2:appendMessage')(
      {},
      {
        roomId,
        body: 'Ready for review',
        idempotencyKey: 'message-ready'
      }
    )) as { sequence: number }
    expect(await handler('roomV2:listEvents')({}, { roomId, afterSequence: 0 })).toMatchObject({
      events: [
        { body: 'room.created' },
        { type: 'member_added', subjectAgentId: 'agent-codex' },
        { body: 'Ready for review' }
      ]
    })
    await handler('roomV2:markRead')({}, { roomId, sequence: message.sequence })
    expect(await handler('roomV2:listRooms')({}, {})).toEqual([
      expect.objectContaining({ room: expect.objectContaining({ id: roomId }), unreadCount: 0 })
    ])
    await handler('roomV2:setMember')(
      {},
      {
        roomId,
        agentId: 'agent-codex',
        present: false,
        idempotencyKey: 'remove-agent-codex'
      }
    )
    expect(grantBoundary.revokeOperatorGrantsForMember).toHaveBeenCalledWith(roomId, 'agent-codex')
    expect(grantBoundary.syncDiscussionGrants).toHaveBeenCalledWith(roomId)
  })

  it('delivers addressed Room messages and forwards committed events to a subscribed renderer', async () => {
    const electron = await import('electron')
    const { registerRoomV2Handlers } = await import('./room-v2')
    const deliver = vi.fn().mockResolvedValue({
      schemaVersion: 1,
      wakeId: 'wake-1',
      targetAgentId: 'agent-codex',
      state: 'accepted',
      attempt: 1,
      updatedAt: NOW
    })
    registerRoomV2Handlers({ getManagedAgentInstances: () => managedAgents } as never, {
      repository,
      getStatus: () => ({ ready: true, legacyImport: null, errorCode: null }),
      deliver,
      ...grantBoundary
    })
    const handler = (channel: string): Handler => {
      const registered = vi
        .mocked(electron.ipcMain.handle)
        .mock.calls.find((call) => call[0] === channel)?.[1]
      expect(registered).toBeTypeOf('function')
      return registered as Handler
    }
    const created = (await handler('roomV2:createRoom')(
      {},
      {
        title: 'Delivery room',
        goal: 'Verify delivery',
        defaultPolicy: 'mention_only',
        memberAgentIds: ['agent-codex'],
        idempotencyKey: 'create-delivery-room'
      }
    )) as { room: { id: string } }
    const roomId = created.room.id
    const sender = {
      id: 42,
      once: vi.fn(),
      isDestroyed: () => false,
      send: vi.fn()
    }
    vi.mocked(electron.webContents.fromId).mockReturnValue(sender as never)
    await handler('roomV2:subscribe')({ sender }, { roomId, subscriptionId: 'subscription-1' })
    const addressed = await handler('roomV2:appendMessage')(
      {},
      {
        roomId,
        body: 'Wake Codex',
        targetAgentId: 'agent-codex',
        idempotencyKey: 'message-wake-codex'
      }
    )
    expect(deliver).not.toHaveBeenCalled()
    await handler('roomV2:deliverMessage')({}, addressed)
    expect(deliver).toHaveBeenCalledWith(addressed)
    expect(sender.send).toHaveBeenCalledWith(
      'roomV2:event',
      expect.objectContaining({ subscriptionId: 'subscription-1', event: addressed })
    )
    await handler('roomV2:unsubscribe')({ sender }, { subscriptionId: 'subscription-1' })
    sender.send.mockClear()
    await handler('roomV2:appendMessage')(
      {},
      { roomId, body: 'After unsubscribe', idempotencyKey: 'message-after-unsubscribe' }
    )
    expect(sender.send).not.toHaveBeenCalled()
  })

  it('fails closed when the Room v2 runtime is unavailable', async () => {
    const electron = await import('electron')
    const { registerRoomV2Handlers } = await import('./room-v2')
    registerRoomV2Handlers({ getManagedAgentInstances: () => managedAgents } as never, {
      repository,
      getStatus: () => ({
        ready: false,
        legacyImport: null,
        errorCode: 'room_v2_legacy_import_failed'
      }),
      deliver: vi.fn(),
      ...grantBoundary
    })
    const listHandler = vi
      .mocked(electron.ipcMain.handle)
      .mock.calls.find((call) => call[0] === 'roomV2:listRooms')?.[1] as Handler
    expect(() => listHandler({}, {})).toThrow('room_v2_unavailable')
  })

  it('registers status and unavailable handlers without opening a failed Room repository', async () => {
    const electron = await import('electron')
    const { registerRoomV2Handlers } = await import('./room-v2')
    const status = { ready: false, legacyImport: null, errorCode: 'room_v2_storage_unavailable' }
    const readRepository = vi.fn((): RoomV2Repository => {
      throw new Error('storage failed')
    })
    expect(() =>
      registerRoomV2Handlers(
        { getManagedAgentInstances: () => [] },
        {
          get repository() {
            return readRepository()
          },
          getStatus: () => status,
          deliver: vi.fn(),
          ...grantBoundary
        }
      )
    ).not.toThrow()
    const handlers = new Map(
      vi
        .mocked(electron.ipcMain.handle)
        .mock.calls.map(([name, handler]) => [name, handler as Handler])
    )
    expect(handlers.get('roomV2:getStatus')?.({})).toEqual(status)
    expect(() => handlers.get('roomV2:createRoom')?.({}, {})).toThrow('room_v2_unavailable')
    expect(readRepository).not.toHaveBeenCalled()
  })
})
