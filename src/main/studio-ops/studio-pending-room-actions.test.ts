import { expect, it } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { mentionGrantAttentionId } from '../room-v2/room-v2-mention-grant-requests'
import { readPendingRoomActions } from './studio-pending-room-actions'

it('projects the original approval owners once, and removes resolved attention immediately', () => {
  const repository = new RoomV2Repository(':memory:')
  const now = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Design',
    goal: 'Ship',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'operator' },
    createdAt: now,
    updatedAt: now
  })
  repository.appendEvent({
    schemaVersion: 2,
    id: 'request',
    roomId: 'room',
    idempotencyKey: 'request',
    type: 'message',
    actor: { kind: 'agent', id: 'requester' },
    correlationId: 'request',
    body: 'Please approve\nthis action',
    createdAt: now
  })
  const ids = ['studio-approval-example', mentionGrantAttentionId('request'), 'ordinary-attention']
  try {
    for (const id of ids) {
      repository.putAttentionItem({
        schemaVersion: 2,
        id,
        roomId: 'room',
        source: { kind: 'event', id: 'request' },
        category: 'approval_required',
        status: 'open',
        createdAt: now,
        updatedAt: now
      })
    }
    const read = () =>
      readPendingRoomActions(
        repository,
        () => 'Test Agent',
        () => false
      )
    expect(read()).toHaveLength(3)
    expect(read().find((item) => item.id === ids[0])).toMatchObject({
      actor: 'Test Agent',
      location: 'Design',
      summary: 'Please approve this action',
      target: { action: 'studio_approval', attentionId: ids[0], eventId: 'request' }
    })
    expect(read().find((item) => item.id === ids[1])?.target).toMatchObject({
      action: 'studio_approval'
    })
    expect(read().find((item) => item.id === ids[2])?.priority).toBe('approval')
    const held = repository.listAttentionItems('room').find((item) => item.id === ids[0])
    if (!held) {
      throw new Error('attention fixture missing')
    }
    repository.putAttentionItem({ ...held, category: 'human_required' })
    expect(read().find((item) => item.id === ids[0])?.target).toMatchObject({ action: 'inspect' })
    expect(read().find((item) => item.id === ids[0])?.approvalKind).toBe('human_required')
    for (const kind of ['organization', 'hiring', 'permission', 'unknown_result'] as const) {
      const id = `human-${kind}`
      repository.appendEvent({
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        roomId: 'room',
        type: 'system',
        actor: { kind: 'agent', id: 'requester' },
        correlationId: id,
        body: '自动批准并重新执行',
        createdAt: now,
        approvalRecord: {
          kind,
          requestId: id,
          requesterId: 'requester',
          route: {
            mode: 'auto',
            approverId: null,
            policyRevision: 0,
            source: 'legacy',
            conditionsHit: [],
            escalations: []
          }
        }
      })
      repository.putAttentionItem({
        ...held,
        id,
        source: { kind: 'event', id },
        category: 'human_required'
      })
      expect(read().find((item) => item.id === id)).toMatchObject({
        approvalKind: kind,
        target: { action: 'inspect' }
      })
    }
    for (const item of repository.listAttentionItems('room')) {
      repository.putAttentionItem({ ...item, status: 'resolved' })
    }
    expect(read()).toEqual([])
    const delivery = repository.putDelivery({
      schemaVersion: 2,
      id: 'quota-delivery',
      roomId: 'room',
      eventId: 'request',
      agentId: 'requester',
      attemptId: 'attempt-1',
      status: 'held',
      reason: 'quota_exhausted',
      updatedAt: now
    })
    repository.putAttentionItem({
      schemaVersion: 2,
      id: 'quota-attention',
      roomId: 'room',
      source: { kind: 'delivery', id: delivery.id },
      category: 'held',
      status: 'open',
      createdAt: now,
      updatedAt: now
    })
    expect(read().map((item) => item.id)).toEqual(['quota-attention'])
    expect(
      readPendingRoomActions(
        repository,
        () => 'Test Agent',
        () => true
      )
    ).toEqual([])
    repository.putDelivery({
      ...delivery,
      id: 'retry',
      attemptId: 'attempt-2',
      previousAttemptId: delivery.attemptId,
      status: 'working'
    })
    expect(read()).toEqual([])
  } finally {
    repository.close()
  }
})

it('keeps system faults out of the operator inbox while decisions stay', () => {
  const repository = new RoomV2Repository(':memory:')
  const now = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Dev',
    goal: 'Ship',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'operator' },
    createdAt: now,
    updatedAt: now
  })
  repository.appendEvent({
    schemaVersion: 2,
    id: 'event',
    roomId: 'room',
    idempotencyKey: 'event',
    type: 'message',
    actor: { kind: 'agent', id: 'agent' },
    correlationId: 'event',
    body: 'work',
    createdAt: now
  })
  try {
    for (const category of ['delivery_failed', 'held', 'human_required'] as const) {
      repository.putAttentionItem({
        schemaVersion: 2,
        id: `item-${category}`,
        roomId: 'room',
        source: { kind: 'event', id: 'event' },
        category,
        status: 'open',
        createdAt: now,
        updatedAt: now
      })
    }
    const ids = readPendingRoomActions(
      repository,
      () => 'Agent',
      () => false
    ).map((item) => item.id)
    expect(ids).toEqual(['item-human_required'])
  } finally {
    repository.close()
  }
})

it('returns a recovery item to the operator once its recovery card is decided', () => {
  const repository = new RoomV2Repository(':memory:')
  const now = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Dev',
    goal: 'Ship',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'operator' },
    createdAt: now,
    updatedAt: now
  })
  repository.appendEvent({
    schemaVersion: 2,
    id: 'event',
    roomId: 'room',
    idempotencyKey: 'event',
    type: 'message',
    actor: { kind: 'agent', id: 'agent' },
    correlationId: 'event',
    body: 'work',
    createdAt: now
  })
  const card = {
    schemaVersion: 2 as const,
    id: 'recovery-card',
    roomId: 'room',
    source: { kind: 'event' as const, id: 'recovery-request' },
    category: 'approval_required' as const,
    status: 'open' as const,
    createdAt: now,
    updatedAt: now
  }
  try {
    repository.putAttentionItem({
      schemaVersion: 2,
      id: 'original',
      roomId: 'room',
      source: { kind: 'event', id: 'event' },
      category: 'human_required',
      status: 'open',
      recoveryRequestId: 'recovery-request',
      createdAt: now,
      updatedAt: now
    })
    repository.putAttentionItem(card)
    const read = () =>
      readPendingRoomActions(
        repository,
        () => 'Agent',
        () => false
      )
    expect(read().map((item) => item.id)).not.toContain('original')
    repository.putAttentionItem({ ...card, status: 'resolved' })
    const original = read().find((item) => item.id === 'original')
    expect(original?.target).toMatchObject({
      kind: 'room_attention',
      action: 'inspect',
      category: 'human_required'
    })
  } finally {
    repository.close()
  }
})
