import { describe, expect, it } from 'vitest'
import {
  usableRoomGrantActions,
  type ManagedAgentAccessSnapshot
} from './managed-agent-access-types'
import type { RoomV2OperatorGrant } from './room-v2-api-types'

const now = Date.parse('2026-10-04T00:00:00Z')
const grant: RoomV2OperatorGrant = {
  grantId: 'grant-a',
  roomId: 'room-a',
  subjectAgentId: 'agent-a',
  issuedBy: 'studio:local-user',
  issuedAt: '2026-10-03T00:00:00Z',
  status: 'active',
  maxRoundTrips: 3,
  remainingRoundTrips: 2,
  actions: ['room.post', 'room.wake']
}
const room: ManagedAgentAccessSnapshot['agents'][number]['rooms'][number] = {
  roomId: 'room-a',
  title: 'Room',
  roomStatus: 'active',
  memberStatus: 'active',
  grants: [grant]
}

describe('read-only Room grant presentation', () => {
  it('keeps the precise granted actions without promoting ordinary membership', () => {
    expect(usableRoomGrantActions(room, grant, now)).toEqual(['room.post', 'room.wake'])
    expect(
      usableRoomGrantActions(
        room,
        { ...grant, actions: ['task.dispatch', 'workflow.advance'] },
        now
      )
    ).toEqual(['task.dispatch', 'workflow.advance'])
  })
  it.each([
    { status: 'revoked' as const },
    { status: 'expired' as const },
    { remainingRoundTrips: 0 },
    { expiresAt: new Date(now).toISOString() },
    { expiresAt: 'invalid' },
    { notBefore: new Date(now + 1).toISOString() },
    { notBefore: 'invalid' },
    { actions: undefined }
  ])('does not label unavailable or legacy grants usable: %j', (updates) => {
    expect(usableRoomGrantActions(room, { ...grant, ...updates }, now)).toEqual([])
  })
  it('removes usable actions when member leaves or room is archived', () => {
    expect(usableRoomGrantActions({ ...room, memberStatus: 'left' }, grant, now)).toEqual([])
    expect(usableRoomGrantActions({ ...room, roomStatus: 'archived' }, grant, now)).toEqual([])
  })
  it('does not treat Room request budget as a review dispatch budget', () => {
    expect(
      usableRoomGrantActions(
        room,
        {
          ...grant,
          remainingRoundTrips: 0,
          actions: ['room.post', 'room.wake', 'task.dispatch', 'workflow.advance']
        },
        now
      )
    ).toEqual(['task.dispatch', 'workflow.advance'])
  })
  it('accepts the exact activation boundary and a future expiration', () => {
    expect(
      usableRoomGrantActions(
        room,
        {
          ...grant,
          notBefore: new Date(now).toISOString(),
          expiresAt: new Date(now + 1).toISOString()
        },
        now
      )
    ).toEqual(grant.actions)
  })
})
