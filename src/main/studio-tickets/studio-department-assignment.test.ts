import { expect, it, vi } from 'vitest'
import { assignAsChief } from './studio-chief-assign'
import { departmentDirectory, organizationOf } from './studio-ticket.fixture'
import type { StudioTicket } from '../../shared/studio-ticket'
import { readStudioTicketDispatchTarget } from './studio-ticket-dispatch'
import { roomTicketTools } from '../room-v2/room-v2-ticket-tools'
import { executeStudioPermission } from '../studio-messaging/studio-permission-execution'
import { captureStudioPermissions } from '../studio-messaging/studio-tool-permissions'

function fixture() {
  const directory = departmentDirectory('dev-room')
  directory.organizationUnits = [
    ...(directory.organizationUnits ?? []),
    { id: 'child', name: '开发子组', kind: 'team', parentId: 'dev', roomId: 'dev-room' },
    { id: 'other-dept', name: '别部', kind: 'department', parentId: 'root' }
  ]
  directory.roles = [
    ...directory.roles,
    { id: 'child-eng', name: '子组工程', organizationUnitId: 'child', responsibilities: '' },
    { id: 'other-eng', name: '别部工程', organizationUnitId: 'other-dept', responsibilities: '' }
  ]
  const open = vi.fn((ticket: StudioTicket) => ticket)
  const organization = () => organizationOf(directory)
  const deps = {
    organization,
    tickets: { open, post: vi.fn() },
    requests: {
      thinkTank: vi.fn(() => {
        throw new Error('not a think tank request')
      }),
      create: vi.fn(() => {
        throw new Error('not a proposal')
      })
    }
  }
  const caller = { kind: 'agent' as const, roomId: 'dev-room', agentId: 'lead' }
  const job = { department: '开发部', title: '修复登录', goal: '修复错误', acceptance: '登录成功' }
  return { directory, deps, caller, job, open }
}

it('allows a department manager to assign a real member post through the existing ticket route', () => {
  const f = fixture()
  const ticket = assignAsChief(f.deps, f.caller, {
    ...f.job,
    assignee: { kind: 'role', roleId: 'dev-eng' }
  })
  expect(ticket).toMatchObject({
    assignee: { kind: 'role', roleId: 'dev-eng' },
    requester: { kind: 'agent', roomId: 'dev-room', agentId: 'lead' }
  })
  const target = readStudioTicketDispatchTarget(
    {
      organization: f.deps.organization,
      rooms: {
        getRoom: (id) => ({
          schemaVersion: 2,
          id,
          idempotencyKey: id,
          kind: 'group',
          title: '开发部',
          status: 'active',
          defaultPolicy: 'mention_only',
          createdBy: { kind: 'operator', id: 'owner' },
          createdAt: '2026-11-07T00:00:00Z',
          updatedAt: '2026-11-07T00:00:00Z'
        }),
        listMembers: () => [
          {
            schemaVersion: 2,
            roomId: 'dev-room',
            agentId: 'eng',
            role: 'member',
            status: 'active',
            joinedAt: '2026-11-07T00:00:00Z'
          }
        ]
      }
    },
    ticket
  )
  expect(target).toMatchObject({ leadAgentId: 'eng', waitingReason: null })
})
it('includes subordinate posts and keeps same-title jobs for different posts distinct', () => {
  const f = fixture()
  const own = assignAsChief(f.deps, f.caller, {
    ...f.job,
    assignee: { kind: 'role', roleId: 'dev-eng' }
  })
  const child = assignAsChief(f.deps, f.caller, {
    ...f.job,
    department: '开发子组',
    assignee: { kind: 'role', roleId: 'child-eng' }
  })
  expect(child.ticketId).not.toBe(own.ticketId)
  const manager = assignAsChief(f.deps, f.caller, {
    ...f.job,
    assignee: { kind: 'role', roleId: 'dev-lead' }
  })
  expect(manager.ticketId).not.toBe(own.ticketId)
})
it('rejects a manager assigning outside its jurisdiction before opening any ticket', () => {
  const f = fixture()
  expect(() =>
    assignAsChief(f.deps, f.caller, {
      ...f.job,
      department: '别部',
      assignee: { kind: 'role', roleId: 'other-eng' }
    })
  ).toThrow('studio_outside_jurisdiction')
  expect(f.open).not.toHaveBeenCalled()
})
it('rejects an ordinary member and a post that does not belong to the requested department', () => {
  const f = fixture()
  expect(() => assignAsChief(f.deps, { ...f.caller, agentId: 'eng' }, f.job)).toThrow(
    'studio_assign_not_chief'
  )
  expect(() =>
    assignAsChief(f.deps, f.caller, { ...f.job, assignee: { kind: 'role', roleId: 'other-eng' } })
  ).toThrow()
  expect(f.open).not.toHaveBeenCalled()
})
it('advertises the existing post assignee schema to all native tool adapters', () => {
  expect(
    roomTicketTools.find((tool) => tool.name === 'studio_assign_ticket')?.inputSchema
  ).toMatchObject({ properties: { assignee: { properties: { roleId: { type: 'string' } } } } })
})

it.each(['lead', 'other'] as const)(
  'preserves explicit dispatcher grants while constraining department managers (%s)',
  async (agentId) => {
    const f = fixture()
    f.directory.roles.push({
      id: 'dispatcher',
      name: '调度',
      responsibilities: '',
      permissionSchemaVersion: 1,
      permissions: { studio_assign_ticket: 'allow' }
    })
    f.directory.profiles = f.directory.profiles.map((profile) =>
      profile.agentId === agentId
        ? {
            ...profile,
            assignments: [
              ...profile.assignments,
              { projectId: null, roleIds: ['dispatcher'], responsibilities: '' }
            ]
          }
        : profile
    )
    let source: string | undefined
    const operation = executeStudioPermission({
      organization: f.deps.organization,
      agentId,
      snapshot: captureStudioPermissions(f.deps.organization(), agentId),
      request: {
        binding: { agent: 'claude', managedAgentId: agentId, sessionId: 'session' },
        turnId: 'turn',
        callId: 'call',
        tool: 'studio_assign_ticket',
        isCurrent: () => true,
        arguments: { ...f.job, department: '别部', assignee: { kind: 'role', roleId: 'other-eng' } }
      },
      projectForArguments: () => null,
      homeRoomId: () => 'dev-room',
      approvals: null,
      invoke: async (args, entitlement) => {
        source = entitlement?.source
        return {
          success: true,
          text: JSON.stringify(assignAsChief(f.deps, { ...f.caller, agentId }, args, entitlement))
        }
      }
    })
    if (agentId === 'lead') {
      await expect(operation).rejects.toThrow('studio_outside_jurisdiction')
      expect(f.open).not.toHaveBeenCalled()
    } else {
      expect((await operation).success).toBe(true)
      expect(f.open).toHaveBeenCalledOnce()
    }
    expect(source).toBe('role')
  }
)
