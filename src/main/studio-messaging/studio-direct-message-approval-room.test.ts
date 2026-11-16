import { afterEach, expect, it, vi } from 'vitest'
import { directMessageApprovalRoom } from './studio-direct-message-approval-room'
import { directMessagesFixture } from './studio-direct-messages.fixture'
import {
  departmentDirectory,
  organizationOf,
  room,
  member
} from '../studio-tickets/studio-ticket.fixture'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const close of cleanups.splice(0)) {
    close()
  }
})
function context() {
  const organization = organizationOf(departmentDirectory('department'))
  organization.agents.find((agent) => agent.agentId === 'eng')!.agentId = 'from'
  const rooms = {
    listRooms: () => [
      { ...room('private'), kind: 'direct' as const },
      room('other'),
      room('department'),
      { ...room('archived'), status: 'archived' as const }
    ],
    listMembers: (id: string) => [member(id, 'from')]
  }
  return { organization, rooms }
}
it('keeps the original home room first', () => {
  const { rooms, organization } = context()
  expect(directMessageApprovalRoom(rooms, organization, 'from', 'chief')).toBe('chief')
})
it('ignores inactive membership and archived rooms when selecting another member room', () => {
  const { rooms, organization } = context()
  rooms.listMembers = (id) => [
    { ...member(id, 'from'), status: id === 'department' ? 'left' : 'active' }
  ]
  expect(directMessageApprovalRoom(rooms, organization, 'from', null)).toBe('other')
})
it('approves an ordinary employee in its department room and sends one request and one reply', async () => {
  const { rooms, organization } = context()
  const f = directMessagesFixture(0, undefined, (id) =>
    directMessageApprovalRoom(rooms, organization, id, null)
  )
  cleanups.push(f.close)
  const sent = await f.service.send(f.caller, 'to', 'bounded question')
  expect(sent.approval?.roomId).toBe('department')
  expect(f.host.send).not.toHaveBeenCalled()
  f.approve('approve')
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledOnce())
  f.change(`studio-dm:${sent.dmId}:request`, {
    status: 'completed',
    turnId: 'receiver-turn',
    finalMessageId: 'answer'
  })
  await vi.waitFor(() => expect(f.host.send).toHaveBeenCalledTimes(2))
  f.change(`studio-dm:${sent.dmId}:reply`, {
    status: 'completed',
    turnId: 'return-turn',
    finalMessageId: 'returned'
  })
  await vi.waitFor(() => expect(f.repository.directMessages.get(sent.dmId)?.status).toBe('replied'))
  f.emit()
  await Promise.resolve()
  expect(f.approvals.request).toHaveBeenCalledOnce()
  expect(f.host.send).toHaveBeenCalledTimes(2)
})
it('fails without any room and posts the existing notice to the sender conversation once', async () => {
  const f = directMessagesFixture(0, undefined, () => null)
  cleanups.push(f.close)
  const sent = await f.service.send(f.caller, 'to', 'bounded question')
  expect(sent).toMatchObject({ status: 'failed', reason: 'studio_dm_approval_room_missing' })
  expect(f.host.send).toHaveBeenCalledOnce()
  expect(f.host.send.mock.calls[0]?.[0]).toEqual(f.caller.binding)
  expect(f.host.send.mock.calls[0]?.[1]).toContain('studio_dm_approval_room_missing')
  expect(f.host.send.mock.calls[0]?.[3].direction).toBe('notice')
  f.emit()
  await Promise.resolve()
  expect(f.host.send).toHaveBeenCalledOnce()
})
