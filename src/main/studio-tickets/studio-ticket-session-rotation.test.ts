import { describe, expect, it, vi } from 'vitest'
import type { StudioTicket } from '../../shared/studio-ticket'
import { StudioTicketSessionRotation } from './studio-ticket-session-rotation'

type Row = Pick<StudioTicket, 'ticketId' | 'kind' | 'status' | 'dispatch'>
const dispatch = { roomId: 'room', eventId: 'e', leadAgentId: 'lead' }

function setup(initial: Row[]) {
  let rows = initial
  let listener: () => void = () => {}
  const renew = vi.fn()
  const rotation = new StudioTicketSessionRotation({
    tickets: {
      list: () => rows,
      subscribe: (next) => {
        listener = next
        return () => {}
      }
    },
    members: () => [
      { agentId: 'lead', status: 'active' },
      { agentId: 'worker', status: 'active' },
      { agentId: 'gone', status: 'removed' }
    ],
    renew
  })
  rotation.start()
  return {
    renew,
    update(next: Row[]) {
      rows = next
      listener()
    }
  }
}

const ticket = (
  ticketId: string,
  status: StudioTicket['status'],
  kind: StudioTicket['kind'] = 'work'
): Row => ({
  ticketId,
  kind,
  status,
  dispatch
})

describe('ticket session rotation', () => {
  it('renews the working members, not the lead, once the last ticket is accepted', () => {
    const f = setup([ticket('t1', 'open')])
    f.update([ticket('t1', 'accepted')])
    expect(f.renew).toHaveBeenCalledTimes(1)
    expect(f.renew).toHaveBeenCalledWith('room', 'worker')
  })

  it('waits while another ticket of the Room is still being worked', () => {
    const f = setup([ticket('t1', 'open'), ticket('t2', 'open')])
    f.update([ticket('t1', 'accepted'), ticket('t2', 'open')])
    expect(f.renew).not.toHaveBeenCalled()
    f.update([ticket('t1', 'accepted'), ticket('t2', 'accepted')])
    expect(f.renew).toHaveBeenCalledTimes(1)
  })

  it('ignores routine runs and tickets accepted before it started', () => {
    const f = setup([ticket('old', 'accepted'), ticket('r', 'open', 'routine')])
    f.update([ticket('old', 'accepted'), ticket('r', 'accepted', 'routine')])
    expect(f.renew).not.toHaveBeenCalled()
  })

  it('keeps going when a member is busy', () => {
    const f = setup([ticket('t1', 'open')])
    f.renew.mockImplementation(() => {
      throw new Error('room_member_busy')
    })
    expect(() => f.update([ticket('t1', 'accepted')])).not.toThrow()
  })
})
