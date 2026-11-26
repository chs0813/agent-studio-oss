import { afterEach, expect, it } from 'vitest'
import { directMessagesFixture } from './studio-direct-messages.fixture'
import { isUnitLeadMemberPair } from '../../shared/studio-unit-lead-member'

const opened: ReturnType<typeof directMessagesFixture>[] = []
afterEach(() => {
  for (const f of opened.splice(0)) {
    f.close()
  }
})

it('a manager and its own unit member are not held by the hourly cap', async () => {
  const f = directMessagesFixture(
    1,
    undefined,
    () => 'home',
    () => true
  )
  opened.push(f)
  await f.service.send(f.caller, 'to', 'q1')
  const second = await f.service.send({ ...f.caller, turnId: 'turn-2' }, 'to', 'q2')
  expect(second.reason).not.toBe('studio_dm_limit_approval')
  expect(f.approvals.request).not.toHaveBeenCalled()
  expect(f.host.send).toHaveBeenCalledTimes(2)
})

it('an exemption lookup that throws keeps the cap', async () => {
  const f = directMessagesFixture(
    1,
    undefined,
    () => 'home',
    () => {
      throw new Error('directory unavailable')
    }
  )
  opened.push(f)
  await f.service.send(f.caller, 'to', 'q1')
  const second = await f.service.send({ ...f.caller, turnId: 'turn-2' }, 'to', 'q2')
  expect(second.reason).toBe('studio_dm_limit_approval')
})

it('only the reporting line is exempt: lead with member, not member with member or another unit', () => {
  const directory = {
    organizationUnits: [
      { id: 'dept', kind: 'department', leadRoleId: 'lead' },
      { id: 'other', kind: 'department', leadRoleId: 'other-lead' },
      { id: 'room', kind: 'group', leadRoleId: 'group-lead' }
    ],
    roles: [
      { id: 'lead', organizationUnitId: 'dept' },
      { id: 'dev', organizationUnitId: 'dept' },
      { id: 'other-lead', organizationUnitId: 'other' },
      { id: 'group-lead', organizationUnitId: 'room' },
      { id: 'group-member', organizationUnitId: 'room' }
    ],
    profiles: [
      { agentId: 'manager', assignments: [{ roleIds: ['lead'] }] },
      { agentId: 'dev-1', assignments: [{ roleIds: ['dev'] }] },
      { agentId: 'dev-2', assignments: [{ roleIds: ['dev'] }] },
      { agentId: 'other-manager', assignments: [{ roleIds: ['other-lead'] }] },
      { agentId: 'host', assignments: [{ roleIds: ['group-lead'] }] },
      { agentId: 'guest', assignments: [{ roleIds: ['group-member'] }] }
    ]
  }
  expect(isUnitLeadMemberPair(directory, 'manager', 'dev-1')).toBe(true)
  expect(isUnitLeadMemberPair(directory, 'dev-1', 'manager')).toBe(true)
  expect(isUnitLeadMemberPair(directory, 'dev-1', 'dev-2')).toBe(false)
  expect(isUnitLeadMemberPair(directory, 'other-manager', 'dev-1')).toBe(false)
  expect(isUnitLeadMemberPair(directory, 'host', 'guest')).toBe(false)
  expect(isUnitLeadMemberPair(directory, 'manager', 'dev-1', { projectOnly: true })).toBe(false)
})
