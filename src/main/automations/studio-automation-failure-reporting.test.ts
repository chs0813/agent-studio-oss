import { afterEach, expect, it } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { room, member } from '../studio-tickets/studio-ticket.fixture'
import { approvalPolicyOrganization } from '../studio-messaging/studio-approval-policy.fixture'
import { studioAutomationFixture, monday8, hour } from './studio-automation-actions.fixture'

const close: (() => void)[] = []
afterEach(() => close.splice(0).forEach((fn) => fn()))
function fixture(failing: boolean) {
  const rooms = new RoomV2Repository(':memory:')
  close.push(() => rooms.close())
  rooms.createRoom(room('chief-room'))
  rooms.putMember(member('chief-room', 'ceo'))
  rooms.createRoom(room('department-room'))
  rooms.putMember(member('department-room', 'bob'))
  const snapshot = approvalPolicyOrganization()
  snapshot.agents.forEach((agent) =>
    agent.assignments.forEach((assignment) => {
      assignment.projectId = null
    })
  )
  Object.assign(snapshot.organizationUnits[0]!, { roomId: 'chief-room' })
  snapshot.organizationUnits.push({
    id: 'bd',
    name: '商业开发部',
    kind: 'department',
    parentId: 'group',
    leadRoleId: 'manager',
    roomId: 'department-room'
  })
  snapshot.roles[0]!.organizationUnitId = 'bd'
  snapshot.roles[1]!.organizationUnitId = 'bd'
  const f = studioAutomationFixture(undefined, () => snapshot, rooms)
  if (failing) {
    f.open.mockImplementation(() => {
      throw new Error('studio_test_action_blocked')
    })
  }
  return { ...f, rooms }
}
it('notifies the scheduled target reporting superior once even when ticket creation fails', async () => {
  const f = fixture(true)
  const automation = f.state.automations[0]!
  const first = await f.actions.evaluate(automation, monday8 + hour, f.runs)
  expect(first?.status).toBe('pending')
  await f.actions.reconcile(f.runs)
  const events = f.rooms.listEvents('chief-room', { limit: 100 }).events
  expect(events).toHaveLength(1)
  expect(events[0]?.subjectAgentId).toBe('ceo')
  expect(events[0]?.sourceRef).toMatchObject({ kind: 'automation', id: first!.id })
  expect(events[0]?.body).toContain('studio_test_action_blocked')
  expect(f.tickets).toEqual([])
})
it('does not send a redundant success notification for scheduled ticket creation', async () => {
  const f = fixture(false)
  await f.actions.evaluate(f.state.automations[0]!, monday8 + hour, f.runs)
  expect(f.rooms.listEvents('chief-room', { limit: 100 }).events).toEqual([])
})
