import { describe, expect, it } from 'vitest'

import type { RoomV2Event } from '../../../../shared/room-v2-types'
import { GROUP_GAP_MS, buildRoomTimelineRows, localDateKey } from './room-timeline-rows'

const OPERATOR = { kind: 'operator', id: 'operator' } as const
const HERMES = { kind: 'agent', id: 'agent-hermes' } as const
const CODEX = { kind: 'agent', id: 'agent-codex' } as const

function message(
  sequence: number,
  actor: RoomV2Event['actor'],
  createdAt = '2026-08-30T11:00:00'
): RoomV2Event {
  return {
    schemaVersion: 2,
    id: `event-${sequence}`,
    roomId: 'room-a',
    idempotencyKey: `key-${sequence}`,
    type: 'message',
    actor,
    correlationId: 'correlation',
    body: `Message ${sequence}`,
    sequence,
    createdAt
  }
}

function membership(sequence: number, createdAt = '2026-08-30T11:00:00'): RoomV2Event {
  return {
    ...message(sequence, OPERATOR, createdAt),
    type: 'member_added',
    subjectAgentId: 'agent-hermes'
  }
}

describe('localDateKey', () => {
  it('answers in the reader timezone rather than UTC', () => {
    // Offset-free input is parsed as local time, so this asserts the local reading without
    // depending on the machine's zone.
    expect(localDateKey('2026-08-30T23:30:00')).toBe('2026-08-30')
    expect(localDateKey('2026-08-31T00:10:00')).toBe('2026-08-31')
  })

  it('returns an empty key for an unparseable timestamp', () => {
    expect(localDateKey('not-a-date')).toBe('')
  })
})

describe('buildRoomTimelineRows', () => {
  it('returns nothing for an empty timeline', () => {
    expect(buildRoomTimelineRows([])).toEqual([])
  })

  it('groups consecutive messages from one actor into a single row', () => {
    const rows = buildRoomTimelineRows([
      message(1, OPERATOR),
      message(2, OPERATOR),
      message(3, OPERATOR)
    ])

    expect(rows.map((row) => row.kind)).toEqual(['date', 'group'])
    const group = rows[1]
    expect(group?.kind === 'group' && group.events).toHaveLength(3)
    expect(group?.kind === 'group' && group.senderKind).toBe('operator')
  })

  it('closes the group when a different actor speaks', () => {
    const rows = buildRoomTimelineRows([
      message(1, OPERATOR),
      message(2, HERMES),
      message(3, HERMES),
      message(4, OPERATOR)
    ])

    const groups = rows.filter((row) => row.kind === 'group')
    expect(groups.map((row) => row.kind === 'group' && row.senderId)).toEqual([
      'operator',
      'agent-hermes',
      'operator'
    ])
    expect(groups.map((row) => row.kind === 'group' && row.events.length)).toEqual([1, 2, 1])
  })

  it('closes the group on a non-message event and keeps it as its own row', () => {
    const rows = buildRoomTimelineRows([message(1, OPERATOR), membership(2), message(3, OPERATOR)])

    expect(rows.map((row) => row.kind)).toEqual(['date', 'group', 'system', 'group'])
  })

  it('closes the group once the gap exceeds the turn window', () => {
    const within = buildRoomTimelineRows([
      message(1, OPERATOR, '2026-08-30T11:00:00'),
      message(2, OPERATOR, '2026-08-30T11:04:59')
    ])
    expect(within.filter((row) => row.kind === 'group')).toHaveLength(1)

    const beyond = buildRoomTimelineRows([
      message(1, OPERATOR, '2026-08-30T11:00:00'),
      message(2, OPERATOR, '2026-08-30T11:05:01')
    ])
    expect(beyond.filter((row) => row.kind === 'group')).toHaveLength(2)
    expect(GROUP_GAP_MS).toBe(300_000)
  })

  it('inserts one separator per calendar day and never groups across it', () => {
    const rows = buildRoomTimelineRows([
      message(1, OPERATOR, '2026-08-30T23:59:00'),
      message(2, OPERATOR, '2026-08-31T00:01:00'),
      message(3, OPERATOR, '2026-08-31T00:02:00')
    ])

    expect(rows.map((row) => row.kind)).toEqual(['date', 'group', 'date', 'group'])
    const dates = rows.filter((row) => row.kind === 'date')
    expect(dates.map((row) => row.kind === 'date' && row.dateKey)).toEqual([
      '2026-08-30',
      '2026-08-31'
    ])
    const groups = rows.filter((row) => row.kind === 'group')
    expect(groups.map((row) => row.kind === 'group' && row.events.length)).toEqual([1, 2])
  })

  it('keeps row keys stable as a group grows', () => {
    const first = buildRoomTimelineRows([message(1, OPERATOR), message(2, OPERATOR)])
    const second = buildRoomTimelineRows([
      message(1, OPERATOR),
      message(2, OPERATOR),
      message(3, OPERATOR)
    ])

    expect(first[1]?.key).toBe('group:event-1')
    expect(second[1]?.key).toBe('group:event-1')
    expect(first[0]?.key).toBe('date:2026-08-30')
  })

  it('does not resume an earlier group when a sender comes back', () => {
    // Why this case matters more than a two-party alternation: in a real Room several Agents
    // answer in turn, so "the same sender spoke again" almost never means "the same turn
    // continued". Resuming the first group would silently reorder the conversation.
    const rows = buildRoomTimelineRows([
      message(1, HERMES),
      message(2, CODEX),
      message(3, HERMES),
      message(4, CODEX)
    ])

    const groups = rows.filter((row) => row.kind === 'group')
    expect(groups.map((row) => row.kind === 'group' && row.senderId)).toEqual([
      'agent-hermes',
      'agent-codex',
      'agent-hermes',
      'agent-codex'
    ])
  })

  it('does not emit a separator for an unparseable timestamp', () => {
    const rows = buildRoomTimelineRows([message(1, OPERATOR, 'not-a-date')])
    expect(rows.map((row) => row.kind)).toEqual(['group'])
  })
})

describe('buildRoomTimelineRows @-mention requests', () => {
  it('shows a member question once when its reply also became the request to another member', () => {
    const reply = { ...message(1, CODEX), body: '@Hermes 17×23?' }
    const request: RoomV2Event = {
      ...message(2, CODEX),
      body: '@Hermes 17×23?',
      causationId: reply.id,
      subjectAgentId: 'agent-hermes',
      agentExchange: {
        phase: 'request',
        requestId: 'event-2',
        grantId: 'grant',
        grantVersion: 'v1',
        requesterId: 'agent-codex',
        requesterEpoch: 0,
        responderId: 'agent-hermes',
        responderEpoch: 0
      }
    }
    const rows = buildRoomTimelineRows([reply, request, message(3, HERMES)])
    expect(
      rows.flatMap((row) => (row.kind === 'group' ? row.events.map((event) => event.id) : []))
    ).toEqual(['event-1', 'event-3'])
  })
})

describe('room timeline noise', () => {
  it('keeps approval records, room edits, and owner execution notes out of the group', () => {
    const decision: RoomV2Event = {
      ...message(2, OPERATOR),
      targetAgentIds: [HERMES.id],
      sourceRef: { kind: 'approval', id: 'approve:item' },
      body: '用户已批准：tool'
    }
    const updated: RoomV2Event = { ...message(3, OPERATOR), type: 'system', body: 'room.updated' }
    const note: RoomV2Event = {
      ...message(4, OPERATOR),
      type: 'system',
      body: '原工具调用开始执行。'
    }
    const created: RoomV2Event = { ...message(5, OPERATOR), type: 'system', body: 'room.created' }
    const rows = buildRoomTimelineRows([message(1, HERMES), decision, updated, note, created])
    expect(rows.map((row) => row.key)).toEqual([
      'date:2026-08-30',
      'group:event-1',
      'system:event-5'
    ])
  })
})
