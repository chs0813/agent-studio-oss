import { describe, expect, it, vi } from 'vitest'
import { retireRoomSession, roomSessionRetirable } from './managed-agent-room-session-retirement'

type Status = { room: string; member: string; bound: boolean }

function repository({ room, member, bound }: Status) {
  const retire = vi.fn(() => 'session-1')
  return {
    retire,
    repo: {
      getRoom: vi.fn(() => ({ id: 'r', status: room })),
      listMembers: vi.fn(() => [{ agentId: 'a', status: member }]),
      getConversationBinding: vi.fn(() => (bound ? { sessionRef: 'session-1' } : null)),
      conversations: { retire }
    }
  }
}

describe('retiring a left or archived Room’s session', () => {
  it('retires a session bound in an archived Room, and one bound after the Agent left', () => {
    for (const state of [
      { room: 'archived', member: 'active', bound: true },
      { room: 'active', member: 'left', bound: true }
    ]) {
      const f = repository(state)
      expect(retireRoomSession(f.repo, { agentId: 'a', roomId: 'r' })).toEqual({
        sessionRef: 'session-1'
      })
      expect(f.retire).toHaveBeenCalledWith('r', 'a')
    }
  })

  it('never offers or retires a working session in an active membership', () => {
    const f = repository({ room: 'active', member: 'active', bound: true })
    expect(
      roomSessionRetirable(
        f.repo,
        { id: 'r', status: 'active' },
        { agentId: 'a', status: 'active' }
      )
    ).toBe(false)
    expect(() => retireRoomSession(f.repo, { agentId: 'a', roomId: 'r' })).toThrow(
      'studio_room_session_not_retirable'
    )
    expect(f.retire).not.toHaveBeenCalled()
  })

  it('refuses when there is no session left to retire', () => {
    const f = repository({ room: 'archived', member: 'left', bound: false })
    expect(() => retireRoomSession(f.repo, { agentId: 'a', roomId: 'r' })).toThrow(
      'studio_room_session_not_retirable'
    )
  })
})
