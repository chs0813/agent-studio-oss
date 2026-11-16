import { afterEach, expect, it, vi } from 'vitest'
import { StudioTicketSchema } from '../../shared/studio-ticket'
import type { NativeSessionToolRequest } from '../../shared/native-session-tool-types'
import type { StudioOrganizationSnapshot } from '../../shared/studio-organization-read'
import { STUDIO_PERMISSION_IDS } from '../../shared/studio-role-permissions'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { room, member } from '../studio-tickets/studio-ticket.fixture'
import { StudioApprovalPolicyOwner } from './studio-approval-policy-owner'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioPermissionActions } from './studio-permission-actions'

const closes: (() => void)[] = []
afterEach(() =>
  closes
    .splice(0)
    .toReversed()
    .forEach((close) => close())
)
const first = { roleId: 'post-one', responsibilities: 'new first responsibilities' }
const second = { roleId: 'post-two', responsibilities: 'new second responsibilities' }
function fixture(ticketRef = false) {
  const repository = new RoomV2Repository(':memory:')
  repository.createRoom(room('room'))
  repository.putMember(member('room', 'worker'))
  repository.putMember(member('room', 'other-agent'))
  const deliver = vi.fn(async () => {})
  const organization: StudioOrganizationSnapshot = {
    schemaVersion: 1,
    directoryRevision: 2,
    organizationUnits: [],
    roles: [
      { id: 'post-one', name: 'First', responsibilities: 'old' },
      { id: 'post-two', name: 'Second', responsibilities: 'old' }
    ],
    agents: []
  }
  const ticket = StudioTicketSchema.parse({
    schemaVersion: 1,
    ticketId: 'ticket',
    parentTicketId: null,
    title: 'Change posts',
    goal: 'Change posts',
    acceptance: 'Read back',
    priority: 'normal',
    department: 'Development',
    unitId: null,
    projectId: null,
    requester: { kind: 'operator' },
    source: { kind: 'user' },
    status: 'open',
    waitingReason: null,
    returns: 0,
    dispatch: null,
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  })
  const policy = new StudioApprovalPolicyOwner({
    repository,
    organization: () => organization,
    forwardToPrivate: async () => {}
  })
  const approvals = new StudioApprovalQueue({
    repository,
    policy,
    describeAgent: (id) => id,
    deliver,
    ticketApprovalSource: () => ticket
  })
  const actions = new StudioPermissionActions({ repository, approvals })
  approvals.permissionActions = actions
  closes.push(() => {
    actions.close()
    repository.close()
  })
  const invoke = vi.fn(async (args: unknown) => {
    const input = firstShape(args)
    const role = organization.roles.find((item) => item.id === input.roleId)
    if (role) {
      role.responsibilities = input.responsibilities
      organization.directoryRevision++
    }
    return { success: true, text: JSON.stringify(role) }
  })
  let planSequence = 0
  let call = 0
  const execute = (
    args = first,
    permissionId: NativeSessionToolRequest['tool'] = 'studio_update_post',
    agentId = 'worker',
    options: {
      projectId?: string | null
      approvalOperatorOnly?: true
      system?: NativeSessionToolRequest['binding']['agent']
    } = {}
  ) =>
    actions.execute({
      agentId,
      roomId: 'room',
      projectId: options.projectId ?? null,
      ...(options.approvalOperatorOnly
        ? { approvalOperatorOnly: options.approvalOperatorOnly }
        : {}),
      snapshot: { directoryRevision: 2, roles: [], agents: [] },
      approvalLegacyMode: 'operator',
      request: {
        binding: {
          agent: options.system ?? 'codex',
          managedAgentId: agentId,
          sessionId: 'session',
          cwd: '/repo'
        },
        turnId: 'turn',
        callId: `call-${++call}`,
        tool: permissionId,
        arguments: args,
        isCurrent: () => true
      },
      invoke
    })
  const requestPlan = (
    entries = [first, second].map((args, i) => ({
      id: `entry-${i}`,
      permissionId: 'studio_update_post',
      arguments: args
    }))
  ) =>
    approvals.request(
      'worker',
      'room',
      {
        category: 'organization',
        title: 'Approved post changes',
        detail: 'Exactly these two changes',
        plan: {
          reference: {
            kind: ticketRef ? 'ticket' : 'document',
            id: ticketRef ? 'ticket' : 'docs/approved-plan.md'
          },
          projectId: null,
          entries
        }
      },
      `plan-${++planSequence}`
    )
  const approve = () => {
    const entry = requestPlan()
    approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
    return entry
  }
  const records = () => repository.listEvents('room', { limit: 100 }).events
  const declinePending = () => {
    for (const entry of approvals.list()) {
      approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'decline' })
    }
  }
  return {
    repository,
    approvals,
    actions,
    invoke,
    execute,
    requestPlan,
    approve,
    ticket,
    records,
    declinePending,
    organization,
    deliver
  }
}
function firstShape(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('roleId' in value) ||
    !('responsibilities' in value) ||
    typeof value.roleId !== 'string' ||
    typeof value.responsibilities !== 'string'
  ) {
    throw new Error('invalid fixture args')
  }
  return { roleId: value.roleId, responsibilities: value.responsibilities }
}

it('uses one operator approval for exact entries, audits each use, then reads back once', async () => {
  const f = fixture()
  const entry = f.approve()
  expect(await f.execute()).toMatchObject({ success: true })
  expect(await f.execute(second)).toMatchObject({ success: true })
  expect(f.approvals.list()).toEqual([])
  expect(f.invoke).toHaveBeenCalledTimes(2)
  expect(f.records().filter((event) => event.approvalPlanUse)).toHaveLength(2)
  const summaries = f.records().filter((event) => event.id.endsWith(':plan-summary'))
  expect(summaries).toHaveLength(1)
  expect(JSON.stringify(summaries[0]?.approvalPlanReadback)).toContain(first.responsibilities)
  expect(JSON.stringify(summaries[0]?.approvalPlanReadback)).toContain(second.responsibilities)
  expect(f.repository.getAttentionItem('room', entry.attentionId)?.status).toBe('resolved')
  expect(f.deliver).toHaveBeenCalledOnce() // Only the original approval result wakes the requester.
})
it.each(['second-use', 'outside-list', 'changed-arguments'] as const)(
  'does not approve %s through a batch; requires a new ordinary decision',
  async (kind) => {
    const f = fixture()
    f.approve()
    if (kind === 'second-use') {
      await f.execute()
    }
    const before = f.invoke.mock.calls.length
    const result = f.execute(
      kind === 'outside-list'
        ? { roleId: 'not-listed', responsibilities: 'new' }
        : kind === 'changed-arguments'
          ? { ...first, responsibilities: 'different' }
          : first
    )
    await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
    expect(f.invoke).toHaveBeenCalledTimes(before)
    f.declinePending()
    expect(await result).toMatchObject({ success: false })
  }
)
it('lets only the operator revoke unused entries and keeps the original approval immutable', async () => {
  const f = fixture()
  const entry = f.approve()
  expect(() =>
    f.approvals.decide(
      { roomId: 'room', attentionId: entry.attentionId, decision: 'revoke' },
      'worker'
    )
  ).toThrow('studio_approval_plan_revoke_operator_only')
  f.approvals.decide({
    roomId: 'room',
    attentionId: entry.attentionId,
    decision: 'revoke',
    note: 'Changed plan'
  })
  const result = f.execute()
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  f.declinePending()
  expect(await result).toMatchObject({ success: false })
  expect(f.invoke).not.toHaveBeenCalled()
  expect(f.records().filter((event) => event.id.endsWith(':plan-revoked'))).toHaveLength(1)
  const { studioApprovalDecisionId } = await import('./studio-approval-attention')
  expect(
    f.repository.getEventById('room', studioApprovalDecisionId(entry.attentionId))?.approvalRecord
      ?.decision
  ).toBe('approve')
  expect(
    f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'revoke' })
  ).toBe('already_handled')
})
it('expires unused entries when the referenced ticket closes', async () => {
  const f = fixture(true)
  f.approve()
  f.ticket.status = 'accepted'
  const result = f.execute()
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  f.declinePending()
  expect(await result).toMatchObject({ success: false })
  expect(f.invoke).not.toHaveBeenCalled()
})
it.each([
  STUDIO_PERMISSION_IDS.spend,
  STUDIO_PERMISSION_IDS.publish,
  STUDIO_PERMISSION_IDS.irreversible,
  STUDIO_PERMISSION_IDS.privacy
])('does not batch a sensitive permission %s', (permissionId) => {
  const f = fixture()
  expect(() => f.requestPlan([{ id: 'sensitive', permissionId, arguments: first }])).toThrow(
    'studio_approval_plan_permission_not_eligible'
  )
})
it('does not lend approval to another agent or silently approve before the operator decides', async () => {
  const f = fixture()
  f.requestPlan()
  const result = f.execute(first, 'studio_update_post', 'other-agent')
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(2))
  expect(f.invoke).not.toHaveBeenCalled()
  f.declinePending()
  expect(await result).toMatchObject({ success: false })
})
it('persists consumption across reconstructed permission owners', async () => {
  const f = fixture()
  f.approve()
  await f.execute()
  f.actions.close()
  const reopened = new StudioPermissionActions({ repository: f.repository, approvals: f.approvals })
  f.approvals.permissionActions = reopened
  closes.push(() => reopened.close())
  const request: NativeSessionToolRequest = {
    binding: { agent: 'codex', managedAgentId: 'worker', sessionId: 'session', cwd: '/repo' },
    turnId: 'next',
    callId: 'next',
    tool: 'studio_update_post',
    arguments: first,
    isCurrent: () => true
  }
  const result = reopened.execute({
    agentId: 'worker',
    roomId: 'room',
    projectId: null,
    snapshot: { directoryRevision: 2, roles: [], agents: [] },
    approvalLegacyMode: 'operator',
    request,
    invoke: f.invoke
  })
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  f.declinePending()
  expect(await result).toMatchObject({ success: false })
  expect(f.invoke).toHaveBeenCalledOnce()
})

it('keeps an approved ticket plan valid while its delivery is awaiting acceptance', async () => {
  const f = fixture(true)
  f.approve()
  f.ticket.status = 'delivered'
  const result = f.execute()
  await vi.waitFor(() => expect(f.invoke).toHaveBeenCalledOnce())
  expect(await result).toMatchObject({ success: true })
})
it('only matches canonical exact arguments and does not lose one-use protection during concurrent calls', async () => {
  const f = fixture()
  f.approve()
  let finish!: (result: { success: boolean; text: string }) => void
  f.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const original = f.execute({ responsibilities: first.responsibilities, roleId: first.roleId })
  await vi.waitFor(() => expect(f.invoke).toHaveBeenCalledOnce())
  const duplicate = f.execute()
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  expect(f.invoke).toHaveBeenCalledOnce()
  f.declinePending()
  expect(await duplicate).toMatchObject({ success: false })
  finish({ success: true, text: 'Original owner completed' })
  expect(await original).toMatchObject({ success: true })
})
it('revokes remaining approval without cancelling an already executing call, and summarizes after it finishes', async () => {
  const f = fixture()
  const entry = f.approve()
  let finish!: (result: { success: boolean; text: string }) => void
  f.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const original = f.execute()
  await vi.waitFor(() => expect(f.invoke).toHaveBeenCalledOnce())
  f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'revoke' })
  f.approvals.reconcilePolicy()
  expect(f.records().filter((event) => event.id.endsWith(':plan-summary'))).toHaveLength(0)
  const disallowed = f.execute(second)
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  f.declinePending()
  expect(await disallowed).toMatchObject({ success: false })
  finish({ success: true, text: 'Original operation finished' })
  await original
  const summaries = f.records().filter((event) => event.id.endsWith(':plan-summary'))
  expect(summaries).toHaveLength(1)
  expect(summaries[0]?.body).toContain('用户已撤销')
  expect(summaries[0]?.body).toContain('未使用，剩余批准已失效')
  f.approvals.reconcilePolicy()
  expect(f.records().filter((event) => event.id.endsWith(':plan-summary'))).toHaveLength(1)
})
it('settles a closed ticket plan and never reports an unexecuted entry as success', () => {
  const f = fixture(true)
  const entry = f.approve()
  f.ticket.status = 'accepted'
  f.approvals.reconcilePolicy()
  expect(f.repository.getAttentionItem('room', entry.attentionId)?.status).toBe('resolved')
  const summary = f.records().find((event) => event.id.endsWith(':plan-summary'))
  expect(summary?.body).toContain('工单已关闭')
  expect(summary?.body).toContain('未使用，剩余批准已失效')
})
it('records an orphaned consumed entry as unverifiable on restart and never replays it', async () => {
  const f = fixture()
  const entry = f.requestPlan([
    { id: 'single', permissionId: 'studio_update_post', arguments: first }
  ])
  f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  const { nativePermissionActionSource } = await import('./studio-permission-action-source')
  const action = nativePermissionActionSource({
    agentId: 'worker',
    projectId: null,
    snapshot: { directoryRevision: 2, roles: [], agents: [] },
    request: {
      binding: { agent: 'codex', managedAgentId: 'worker', sessionId: 'session', cwd: '/repo' },
      turnId: 'lost',
      callId: 'lost',
      tool: 'studio_update_post',
      arguments: first,
      isCurrent: () => true
    }
  }).action
  expect(f.approvals.claimPlanUse(action)).toBeTruthy()
  f.approvals.reconcilePolicy()
  const summary = f.records().find((event) => event.id.endsWith(':plan-summary'))
  expect(summary?.body).toContain('结果无法核实')
  expect(f.invoke).not.toHaveBeenCalled()
  const result = f.execute()
  await vi.waitFor(() => expect(f.approvals.list()).toHaveLength(1))
  f.declinePending()
  expect(await result).toMatchObject({ success: false })
})

it('keeps full parameters and final readback inspectable beyond a Room message body limit', async () => {
  const f = fixture()
  const largeFirst = { ...first, responsibilities: 'x'.repeat(7000) }
  const largeSecond = { ...second, responsibilities: 'y'.repeat(7000) }
  const entry = f.requestPlan(
    [largeFirst, largeSecond].map((arguments_, i) => ({
      id: `large-${i}`,
      permissionId: 'studio_update_post',
      arguments: arguments_
    }))
  )
  expect(entry.body.length).toBeLessThanOrEqual(12000)
  f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  expect(await f.execute(largeFirst)).toMatchObject({ success: true })
  expect(await f.execute(largeSecond)).toMatchObject({ success: true })
  const summary = f.records().find((event) => event.id.endsWith(':plan-summary'))
  expect(summary?.body?.length).toBeLessThanOrEqual(12000)
  expect(JSON.stringify(summary?.approvalPlanReadback)).toContain(largeFirst.responsibilities)
  expect(JSON.stringify(summary?.approvalPlanReadback)).toContain(largeSecond.responsibilities)
})

it('uses an explicit operator-approved entry without weakening the default operator-only gate', async () => {
  const f = fixture()
  f.approve()
  expect(
    await f.execute(first, 'studio_update_post', 'worker', { approvalOperatorOnly: true })
  ).toMatchObject({ success: true })
  expect(f.invoke).toHaveBeenCalledOnce()
})
it('does not override a later forbidden policy', async () => {
  const f = fixture()
  f.approve()
  f.organization.approvalPolicy = {
    schemaVersion: 1,
    global: { organization: { mode: 'forbidden' } },
    byRole: {}
  }
  expect(await f.execute()).toMatchObject({ success: false })
  expect(f.invoke).not.toHaveBeenCalled()
})
it('rejects duplicate entry identities and non-JSON parameters before asking for approval', () => {
  const f = fixture()
  expect(() =>
    f.requestPlan([
      { id: 'same', permissionId: 'studio_update_post', arguments: first },
      { id: 'same', permissionId: 'studio_update_post', arguments: second }
    ])
  ).toThrow('studio_approval_plan_duplicate_entry')
  expect(() =>
    f.approvals.request('worker', 'room', {
      category: 'organization',
      title: 'bad input',
      detail: 'not JSON',
      plan: {
        reference: { kind: 'document', id: 'docs/plan' },
        projectId: null,
        entries: [
          { id: 'one', permissionId: 'studio_update_post', arguments: { value: () => 'bad' } }
        ]
      }
    })
  ).toThrow('studio_approval_plan_json_arguments_required')
})

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
  'applies the shared one-use permission contract to a %s host request',
  async (system) => {
    const f = fixture()
    f.approve()
    expect(await f.execute(first, 'studio_update_post', 'worker', { system })).toMatchObject({
      success: true
    })
    expect(f.records().find((event) => event.approvalPlanUse)?.permissionAction?.system).toBe(
      system
    )
    expect(f.invoke).toHaveBeenCalledOnce()
  }
)
it('does not let a project mismatch or an additional sensitive permission consume an approved entry', async () => {
  const f = fixture()
  f.approve()
  const { nativePermissionActionSource } = await import('./studio-permission-action-source')
  const action = nativePermissionActionSource({
    agentId: 'worker',
    projectId: null,
    snapshot: { directoryRevision: 2, roles: [], agents: [] },
    request: {
      binding: { agent: 'codex', managedAgentId: 'worker', sessionId: 'session', cwd: '/repo' },
      turnId: 'scope',
      callId: 'scope',
      tool: 'studio_update_post',
      arguments: first,
      isCurrent: () => true
    }
  }).action
  expect(f.approvals.claimPlanUse({ ...action, projectId: 'other-project' })).toBeUndefined()
  expect(
    f.approvals.claimPlanUse({
      ...action,
      requiredPermissionIds: [action.permissionId, STUDIO_PERMISSION_IDS.privacy]
    })
  ).toBeUndefined()
  expect(await f.execute()).toMatchObject({ success: true })
  expect(f.invoke).toHaveBeenCalledOnce()
})

it('can approve a still-unclosed delivered ticket and refuses an already closed ticket', () => {
  const f = fixture(true)
  f.ticket.status = 'delivered'
  expect(() => f.approve()).not.toThrow()
  f.ticket.status = 'accepted'
  expect(() => f.requestPlan()).toThrow('studio_approval_plan_ticket_closed_or_unavailable')
})

it('withdraws an undecided plan when its ticket closes and rejects a late approval', () => {
  const f = fixture(true)
  const entry = f.requestPlan()
  f.ticket.status = 'accepted'
  f.approvals.reconcilePolicy()
  expect(f.approvals.list()).toEqual([])
  expect(
    f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  ).toBe('already_handled')
  expect(f.invoke).not.toHaveBeenCalled()
  expect(f.deliver).not.toHaveBeenCalled()
})
it('restores approval from the original operator decision after a crash before activation', async () => {
  const f = fixture()
  const entry = f.approve()
  const original = f.repository.getAttentionItem('room', entry.attentionId)!
  f.repository.putAttentionItem({
    ...original,
    category: 'approval_required',
    status: 'resolved',
    approvedPlan: undefined
  })
  const result = f.execute()
  await vi.waitFor(() => expect(f.invoke).toHaveBeenCalledOnce())
  expect(await result).toMatchObject({ success: true })
  expect(f.approvals.list()).toEqual([])
})
it('restores revocation from its immutable audit when the attention update was interrupted', () => {
  const f = fixture()
  const entry = f.approve()
  const original = f.repository.getAttentionItem('room', entry.attentionId)!
  f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'revoke' })
  f.repository.putAttentionItem(original)
  f.approvals.reconcilePolicy()
  expect(f.repository.getAttentionItem('room', entry.attentionId)?.status).toBe('resolved')
  expect(f.records().find((event) => event.id.endsWith(':plan-summary'))?.body).toContain(
    '用户已撤销'
  )
  expect(f.invoke).not.toHaveBeenCalled()
})

it('only recovers actual operator-approved plans instead of repeatedly selecting declined requests', () => {
  const f = fixture()
  const denied = f.requestPlan()
  f.approvals.decide({ roomId: 'room', attentionId: denied.attentionId, decision: 'decline' })
  const approved = f.approve()
  const item = f.repository.getAttentionItem('room', approved.attentionId)!
  f.repository.putAttentionItem({
    ...item,
    category: 'approval_required',
    status: 'resolved',
    approvedPlan: undefined
  })
  expect(f.repository.listRoomApprovalRecovery('room', 'plan').map((row) => row.id)).toEqual([
    approved.attentionId
  ])
})

it('closes a stale held card from its existing final summary without writing or executing twice', async () => {
  const f = fixture()
  const entry = f.approve()
  const original = f.repository.getAttentionItem('room', entry.attentionId)!
  await f.execute()
  await f.execute(second)
  f.repository.putAttentionItem(original)
  f.approvals.reconcilePolicy()
  expect(f.repository.getAttentionItem('room', entry.attentionId)?.status).toBe('resolved')
  expect(f.records().filter((event) => event.id.endsWith(':plan-summary'))).toHaveLength(1)
  expect(f.invoke).toHaveBeenCalledTimes(2)
})
it('requires an actual operator decision for a plan even if ordinary organization approvals are automatic', async () => {
  const f = fixture()
  f.organization.approvalPolicy = {
    schemaVersion: 1,
    global: { organization: { mode: 'auto' } },
    byRole: {}
  }
  const entry = f.requestPlan()
  expect(entry.status).toBe('open')
  const item = f.repository.getAttentionItem('room', entry.attentionId)!
  expect(f.repository.getEventById('room', item.source.id)?.approvalRecord?.route.mode).toBe(
    'operator'
  )
  f.approvals.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  expect(await f.execute()).toMatchObject({ success: true })
  expect(f.records().filter((event) => event.approvalPlanUse)).toHaveLength(1)
})
