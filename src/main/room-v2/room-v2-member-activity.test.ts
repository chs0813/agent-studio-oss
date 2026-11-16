import { describe, expect, it } from 'vitest'
import type { RoomV2AttentionItem, RoomV2Delivery } from '../../shared/room-v2-types'
import { listRoomMemberActivity } from './room-v2-member-activity'
import { undeliveredAttentionId } from './room-v2-native-delivery-records'

const delivery = (agentId: string, status: RoomV2Delivery['status']): RoomV2Delivery => ({
  schemaVersion: 2,
  id: `delivery-${agentId}`,
  eventId: `event-${agentId}`,
  roomId: 'room-1',
  agentId,
  attemptId: 'attempt-1',
  status,
  updatedAt: '2026-10-22T10:05:00.000Z'
})

describe('listRoomMemberActivity', () => {
  it('does not assign another recipient’s undelivered action for a shared event', () => {
    const repository = {
      listLatestMemberDeliveries: () =>
        ['a', 'b'].map((agentId) => ({
          ...delivery(agentId, 'failed'),
          eventId: 'shared',
          wakeId: `wake-${agentId}`
        })),
      getEventById: () => null
    }
    const item: RoomV2AttentionItem = {
      schemaVersion: 2,
      id: undeliveredAttentionId('wake-b'),
      roomId: 'room-1',
      source: { kind: 'event', id: 'shared' },
      category: 'delivery_failed',
      status: 'open',
      createdAt: '2026-10-22T10:05:00.000Z',
      updatedAt: '2026-10-22T10:05:00.000Z'
    }
    expect(
      listRoomMemberActivity(repository, 'room-1', [item]).map((row) => row.attentionId)
    ).toEqual([undefined, item.id])
  })
  it('links only an open attention item for the exact delivery', () => {
    const item: RoomV2AttentionItem = {
      schemaVersion: 2,
      id: 'attention-b',
      roomId: 'room-1',
      source: { kind: 'delivery', id: 'delivery-b' },
      category: 'human_required',
      status: 'open',
      createdAt: '2026-10-22T10:05:00.000Z',
      updatedAt: '2026-10-22T10:05:00.000Z'
    }
    const repository = {
      listLatestMemberDeliveries: () => [delivery('a', 'unknown'), delivery('b', 'unknown')],
      getEventById: () => null
    }
    expect(
      listRoomMemberActivity(repository, 'room-1', [item]).map((row) => row.attentionId)
    ).toEqual([undefined, 'attention-b'])
    expect(
      listRoomMemberActivity(repository, 'room-1', [{ ...item, status: 'resolved' }]).every(
        (row) => row.attentionId === undefined
      )
    ).toBe(true)
  })
  it('maps each member’s latest delivery to working, attention or done', () => {
    const repository = {
      listLatestMemberDeliveries: () => [
        delivery('a', 'wake_requested'),
        delivery('b', 'unknown'),
        delivery('c', 'completed'),
        delivery('d', 'cancelled')
      ],
      getEventById: (_roomId: string, eventId: string) =>
        eventId === 'event-a' ? { createdAt: '2026-10-22T10:00:00.000Z' } : null
    }
    expect(listRoomMemberActivity(repository, 'room-1')).toEqual([
      { agentId: 'a', state: 'working', since: '2026-10-22T10:00:00.000Z' },
      {
        agentId: 'b',
        state: 'attention',
        since: '2026-10-22T10:05:00.000Z',
        deliveryStatus: 'unknown',
        reasonCode: 'outcome_unknown'
      },
      { agentId: 'c', state: 'done', since: '2026-10-22T10:05:00.000Z' }
    ])
  })
})

it('shows the last actual model only for its exact room member without changing execution state', () => {
  const rows = listRoomMemberActivity(
    {
      listLatestMemberDeliveries: () => [delivery('a', 'completed'), delivery('b', 'held')],
      getEventById: () => null
    },
    'room-1',
    [],
    (roomId, agentId) =>
      roomId === 'room-1' && agentId === 'a'
        ? { model: 'claude-opus-5-5', reportedAt: '2026-10-22T10:04:00.000Z' }
        : null
  )
  expect(rows[0]).toMatchObject({
    model: 'claude-opus-5-5',
    modelReportedAt: '2026-10-22T10:04:00.000Z',
    state: 'done'
  })
  expect(rows[1]).toMatchObject({ deliveryStatus: 'held', state: 'attention' })
  expect(rows[1].model).toBeUndefined()
})

describe('a failure someone has already dealt with', () => {
  const failed: RoomV2Delivery = {
    ...delivery('agent-1', 'failed'),
    wakeId: 'wake-1',
    reason: 'claude_rate_limit',
    quotaResetAt: '2026-11-04T12:40:00.000Z'
  }
  const repo = {
    listLatestMemberDeliveries: () => [failed],
    getEventById: () => null
  }
  const item = (status: RoomV2AttentionItem['status']): RoomV2AttentionItem => ({
    schemaVersion: 2,
    id: 'attention-1',
    roomId: 'room-1',
    source: { kind: 'delivery', id: failed.id },
    category: 'human_required',
    status,
    createdAt: '2026-11-04T12:30:20.076Z',
    updatedAt: '2026-11-05T05:23:43.669Z'
  })

  it('is history, not a request, once its item is resolved', () => {
    const [activity] = listRoomMemberActivity(repo, 'room-1', [item('resolved')])
    expect(activity).toMatchObject({
      state: 'done',
      settledFailure: true,
      eventId: failed.eventId,
      reasonCode: 'quota_exhausted',
      quotaResetAt: '2026-11-04T12:40:00.000Z'
    })
    expect(activity?.attentionId).toBeUndefined()
  })

  it('still asks for attention while its item is open, and when it never raised one', () => {
    expect(listRoomMemberActivity(repo, 'room-1', [item('open')])[0]).toMatchObject({
      state: 'attention',
      attentionId: 'attention-1'
    })
    expect(listRoomMemberActivity(repo, 'room-1', [])[0]).toMatchObject({ state: 'attention' })
  })
})
