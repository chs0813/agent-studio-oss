import { afterEach, expect, it, vi } from 'vitest'
import type { StudioApprovalKind } from '../../shared/studio-approval-policy'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import type { NativeSessionToolResult } from '../../shared/native-session-tool-types'
import type { StudioToolEntitlement } from './studio-permission-execution'
import { executeRoomTicketTool } from '../room-v2/room-v2-ticket-tools'
import { approvalTicket } from '../studio-tickets/studio-ticket-approval.fixture'
import { setStudioWorkflowRunner } from '../studio-workflows/studio-workflow-runner'
import { StudioOrganizationAdmin } from '../studio-tickets/studio-organization-admin'
import { prepareStructureWrite } from '../persistence/loading-store/managed-agent-structure-writes'
import { StudioPermissionActions } from './studio-permission-actions'
import { executeStudioPermission } from './studio-permission-execution'
import { captureStudioPermissions } from './studio-tool-permissions'
import { ticketApprovalsFixture } from '../studio-tickets/studio-ticket-approvals.fixture'
import { organizationOf } from '../studio-tickets/studio-ticket.fixture'

const cleanups: (() => void)[] = []
afterEach(() => {
  cleanups.splice(0).forEach((close) => close())
  setStudioWorkflowRunner(null)
})
const cases = [
  ['studio_create_department', 'organization'],
  ['studio_create_post', 'organization'],
  ['studio_appoint', 'organization'],
  ['studio_set_post_tier', 'organization'],
  ['studio_review_ticket', 'ticket_review'],
  ['studio_run_workflow', 'workflow']
] as const

function fixture(
  tool: (typeof cases)[number][0],
  kind: StudioApprovalKind,
  mode?: 'auto' | 'operator' | 'superior' | 'forbidden',
  permission: 'allow' | 'approval' = 'allow'
) {
  const f = ticketApprovalsFixture()
  f.directory.roles = f.directory.roles.map((role) =>
    role.id === 'dev-lead'
      ? {
          ...role,
          managerRoleId: 'chair',
          permissionSchemaVersion: 1,
          permissions: { [tool]: permission }
        }
      : role
  )
  if (mode) {
    f.directory.approvalPolicy = { schemaVersion: 1, global: { [kind]: { mode } }, byRole: {} }
  }
  const organization = () => ({
    ...organizationOf(f.directory),
    approvalPolicy: f.directory.approvalPolicy
  })
  const actions = new StudioPermissionActions({ repository: f.repository, approvals: f.approvals })
  f.approvals.permissionActions = actions
  cleanups.push(() => {
    actions.close()
    f.close()
  })
  const invoke = vi.fn<
    (args: unknown, entitlement?: StudioToolEntitlement) => Promise<NativeSessionToolResult>
  >(async () => ({ success: true, text: 'original effect returned' }))
  const request: NativeSessionToolRequest = {
    binding: { agent: 'codex', managedAgentId: 'lead', sessionId: 'session', cwd: '/fixture' },
    tool,
    arguments: { reason: 'original request' },
    turnId: 'turn',
    callId: 'call',
    isCurrent: () => true
  }
  const input = {
    agentId: 'lead',
    snapshot: captureStudioPermissions(organization(), 'lead'),
    request,
    projectForArguments: () => 'web',
    homeRoomId: () => 'dev-room',
    approvals: f.approvals,
    organization,
    invoke
  }
  return { ...f, actions, input, invoke }
}

it.each(cases)(
  'routes %s through its own %s policy even when the role allows the tool',
  async (tool, kind) => {
    const f = fixture(tool, kind, 'operator')
    const operation = executeStudioPermission(f.input)
    expect(f.invoke).not.toHaveBeenCalled()
    const entry = f.approvals.list()[0]
    expect(entry).toBeDefined()
    const source = f.repository
      .listAttentionItems(entry.roomId)
      .find((item) => item.id === entry.attentionId)
    const request = source ? f.repository.getEventById(entry.roomId, source.source.id) : null
    expect(request?.approvalRecord?.kind).toBe(kind)
    f.approvals.decide({
      roomId: entry.roomId,
      attentionId: entry.attentionId,
      decision: 'approve'
    })
    f.actions.reconcile()
    expect(await operation).toMatchObject({ success: true })
    expect(f.invoke).toHaveBeenCalledExactlyOnceWith(
      { reason: 'original request' },
      expect.objectContaining({ source: 'role', permissionId: tool })
    )
    expect(f.deliver).not.toHaveBeenCalled()
  }
)

it.each(cases)('preserves the original no-policy execution path for %s', async (tool, kind) => {
  const f = fixture(tool, kind)
  expect(await executeStudioPermission(f.input)).toMatchObject({ success: true })
  expect(f.invoke).toHaveBeenCalledOnce()
  expect(f.approvals.list()).toEqual([])
})

it.each(['auto', 'forbidden'] as const)(
  'enforces configured %s business policy before the original effect',
  async (mode) => {
    const f = fixture('studio_run_workflow', 'workflow', mode)
    const result = await executeStudioPermission(f.input)
    expect(result.success).toBe(mode === 'auto')
    expect(f.invoke).toHaveBeenCalledTimes(mode === 'auto' ? 1 : 0)
    expect(f.approvals.list()).toEqual([])
  }
)

it('uses one policy decision and original continuation when a role also requires approval', async () => {
  const f = fixture('studio_run_workflow', 'workflow', 'superior', 'approval')
  const operation = executeStudioPermission(f.input)
  expect(f.invoke).not.toHaveBeenCalled()
  const entry = f.approvals.list()[0]
  expect(f.forward).toHaveBeenCalledOnce()
  f.approvals.decide(
    { roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' },
    'chair'
  )
  f.actions.reconcile()
  expect(await operation).toMatchObject({ success: true })
  expect(f.invoke).toHaveBeenCalledOnce()
  expect(f.approvals.list()).toEqual([])
})

it('requires user approval when an appointment changes the superior’s own role assignment', async () => {
  const f = fixture('studio_appoint', 'organization', 'auto')
  f.input.request.arguments = { roleId: 'chair', agentId: 'chair' }
  const operation = executeStudioPermission(f.input)
  expect(f.invoke).not.toHaveBeenCalled()
  const entry = f.approvals.list()[0]
  expect(f.approvals.canDecide(entry.roomId, entry.attentionId, 'chair')).toBe(false)
  f.approvals.decide({ roomId: entry.roomId, attentionId: entry.attentionId, decision: 'decline' })
  f.actions.reconcile()
  expect(await operation).toMatchObject({ success: false })
})

it('reads the original work report for the assigned reviewer and accepts through the original ticket service', async () => {
  const f = fixture('studio_review_ticket', 'ticket_review', 'superior')
  const { ticket } = f.kernel.tickets.create({
    ...approvalTicket(),
    ticketId: 'work',
    kind: 'work',
    approvalOwner: undefined,
    hire: null,
    projectId: 'web',
    status: 'delivered',
    report: 'Private original delivery',
    dispatch: { roomId: 'tank-room', eventId: 'work-dispatch', leadAgentId: 'chair' },
    requester: { kind: 'agent', agentId: 'lead', roomId: 'dev-room' }
  })
  f.input.request.arguments = { ticketId: ticket.ticketId, verdict: 'accept' }
  f.invoke.mockImplementation(
    async (args, entitlement) =>
      (await executeRoomTicketTool(
        'studio_review_ticket',
        args,
        { kind: 'agent', agentId: 'lead', roomId: 'dev-room' },
        f.tickets,
        entitlement
      )) ?? { success: false, text: 'not handled' }
  )
  const operation = executeStudioPermission(f.input)
  const entry = f.approvals.list()[0]
  const read = f.approvals.execute(
    'studio_list_approvals',
    { roomId: entry.roomId, attentionId: entry.attentionId },
    { agentId: 'chair', roomId: 'tank-room' }
  )
  expect(JSON.parse(read?.text ?? 'null')).toMatchObject([
    {
      source: {
        resource: {
          ticketId: 'work',
          report: 'Private original delivery',
          requester: { agentId: 'lead' }
        }
      }
    }
  ])
  f.approvals.decide(
    { roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' },
    'chair'
  )
  f.actions.reconcile()
  expect(await operation).toMatchObject({ success: true })
  expect(f.kernel.tickets.get('work')?.status).toBe('accepted')
  expect(f.kernel.tickets.list()).toHaveLength(1)
  expect(f.invoke).toHaveBeenCalledOnce()
})

it('reads the original workflow catalog entry and runs through its original owner after approval', async () => {
  const f = fixture('studio_run_workflow', 'workflow', 'superior')
  const run = vi.fn(async () => ({ runId: 'run', status: 'running' }))
  setStudioWorkflowRunner({
    list: () => [
      {
        automationId: 'one',
        name: 'Original workflow',
        enabled: true,
        schedule: 'manual',
        lastRun: null
      }
    ],
    projectFor: () => 'web',
    run
  })
  f.input.request.arguments = { automationId: 'one', reason: 'Requested work' }
  f.invoke.mockImplementation(
    async (args, entitlement) =>
      (await executeRoomTicketTool(
        'studio_run_workflow',
        args,
        { kind: 'agent', agentId: 'lead', roomId: 'dev-room' },
        f.tickets,
        entitlement
      )) ?? { success: false, text: 'not handled' }
  )
  const operation = executeStudioPermission(f.input)
  const entry = f.approvals.list()[0]
  const read = f.approvals.execute(
    'studio_list_approvals',
    { roomId: entry.roomId, attentionId: entry.attentionId },
    { agentId: 'chair', roomId: 'tank-room' }
  )
  expect(JSON.parse(read?.text ?? 'null')).toMatchObject([
    { source: { resource: { automationId: 'one', name: 'Original workflow', projectId: 'web' } } }
  ])
  expect(run).not.toHaveBeenCalled()
  f.approvals.decide(
    { roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' },
    'chair'
  )
  f.actions.reconcile()
  expect(await operation).toMatchObject({ success: true })
  expect(run).toHaveBeenCalledExactlyOnceWith('one')
})

it('does not expand a legacy caller’s authority when a new role is assigned during its frozen native turn', async () => {
  const f = fixture('studio_create_post', 'organization')
  f.directory.roles = f.directory.roles.map(
    ({ permissions: _permissions, permissionSchemaVersion: _version, ...role }) => role
  )
  f.input.snapshot = captureStudioPermissions(f.input.organization(), 'lead')
  f.directory.profiles
    .find((profile) => profile.agentId === 'lead')
    ?.assignments[0]?.roleIds.push('chair')
  expect(await executeStudioPermission(f.input)).toMatchObject({ success: false })
  expect(f.invoke).not.toHaveBeenCalled()
})

it('creates the approved post through the original organization writer', async () => {
  const f = fixture('studio_create_post', 'organization', 'operator')
  f.directory.roles = f.directory.roles.map((role) =>
    role.id === 'hr' ? { ...role, organizationUnitId: 'eff' } : role
  )
  const save = vi.fn((input: unknown) => {
    Object.assign(
      f.directory,
      prepareStructureWrite(
        input,
        f.directory,
        f.directory.profiles.map((profile) => ({ id: profile.agentId })),
        f.directory.projects
      )
    )
    return f.directory
  })
  f.tickets.organizationAdmin = new StudioOrganizationAdmin({
    directory: () => f.directory,
    organization: f.input.organization,
    saveStructure: save
  })
  f.input.request.arguments = {
    unitId: 'dev',
    name: 'New post',
    managerRoleId: 'dev-lead',
    responsibilities: 'Requested work'
  }
  f.invoke.mockImplementation(
    async (args, entitlement) =>
      (await executeRoomTicketTool(
        'studio_create_post',
        args,
        { kind: 'agent', agentId: 'lead', roomId: 'dev-room' },
        f.tickets,
        entitlement
      )) ?? { success: false, text: 'not handled' }
  )
  const operation = executeStudioPermission(f.input)
  expect(save).not.toHaveBeenCalled()
  const entry = f.approvals.list()[0]
  f.approvals.decide({ roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' })
  f.actions.reconcile()
  const result = await operation
  if (!result.success) {
    await f.invoke.mock.results[0]?.value
  }
  expect(result).toMatchObject({ success: true })
  expect(save).toHaveBeenCalledOnce()
  expect(f.directory.roles.filter((role) => role.name === 'New post')).toHaveLength(1)
})

it('stops a pending appointment if it would now affect the approver’s own post', async () => {
  const f = fixture('studio_appoint', 'organization', 'superior')
  f.directory.roles.push({ id: 'new-post', name: 'New post', responsibilities: '' })
  f.input.request.arguments = { roleId: 'new-post', agentId: 'eng' }
  const operation = executeStudioPermission(f.input)
  const entry = f.approvals.list()[0]
  f.directory.profiles
    .find((profile) => profile.agentId === 'chair')
    ?.assignments[0]?.roleIds.push('new-post')
  f.approvals.decide(
    { roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' },
    'chair'
  )
  f.actions.reconcile()
  expect(await operation).toMatchObject({ success: false })
  expect(f.invoke).not.toHaveBeenCalled()
})

it('does not disclose another requester’s work report or a report moved to a different project', async () => {
  const f = fixture('studio_review_ticket', 'ticket_review', 'superior')
  const { ticket } = f.kernel.tickets.create({
    ...approvalTicket(),
    ticketId: 'other',
    kind: 'work',
    approvalOwner: undefined,
    hire: null,
    projectId: 'web',
    status: 'delivered',
    report: 'Confidential report'
  })
  f.input.request.arguments = { ticketId: ticket.ticketId, verdict: 'accept' }
  const operation = executeStudioPermission(f.input)
  const entry = f.approvals.list()[0]
  const read = () =>
    f.approvals.execute(
      'studio_list_approvals',
      { roomId: entry.roomId, attentionId: entry.attentionId },
      { agentId: 'chair', roomId: 'tank-room' }
    )
  expect(read).toThrow('studio_ticket_approval_source_unverifiable')
  f.kernel.tickets.update(ticket.ticketId, (current) => ({
    ...current,
    projectId: 'other',
    requester: { kind: 'agent', agentId: 'lead', roomId: 'dev-room' }
  }))
  expect(read).toThrow('studio_ticket_approval_source_unverifiable')
  f.approvals.decide(
    { roomId: entry.roomId, attentionId: entry.attentionId, decision: 'decline' },
    'chair'
  )
  f.actions.reconcile()
  expect(await operation).toMatchObject({ success: false })
})
