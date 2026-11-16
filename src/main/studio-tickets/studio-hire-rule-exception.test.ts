import { afterEach, expect, it, vi } from 'vitest'
import {
  HireRequestSchema,
  HireSubmissionSchema,
  classifyHireEscalation
} from '../../shared/studio-hire-request'
import { hireRequestFromSubmission, holdsChiefPost } from './studio-hire-submission'
import { organizationOf } from './studio-ticket.fixture'
import {
  ticketApprovalsFixture,
  hiringLead,
  hiringRequest
} from './studio-ticket-approvals.fixture'
import { approvalTicket } from './studio-ticket-approval.fixture'
import { ticketApprovalSource } from './studio-ticket-approval-source'
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((close) => close()))
function fixture() {
  const f = ticketApprovalsFixture('superior')
  cleanups.push(f.close)
  return f
}
const exception = { reason: '需要该系统完成特殊验证', userSpecified: false }
it('keeps both system defaults and tells callers how to request a user exception', () => {
  const f = fixture()
  const snapshot = organizationOf(f.directory)
  expect(() =>
    hireRequestFromSubmission(snapshot, 'lead', { ...hiringRequest, system: 'claude' })
  ).toThrow(/studio_hire_executor_must_not_be_claude.*ruleException/)
  expect(
    hireRequestFromSubmission(snapshot, 'lead', {
      ...hiringRequest,
      system: 'claude',
      ruleException: exception
    })
  ).toMatchObject({ ruleException: exception, escalation: { toUser: true } })
  snapshot.roles.push({
    id: 'vacant-lead',
    name: 'Vacant Lead',
    responsibilities: '',
    organizationUnitId: 'dev'
  })
  snapshot.organizationUnits = snapshot.organizationUnits.map((unit) =>
    unit.id === 'dev' ? { ...unit, leadRoleId: 'vacant-lead' } : unit
  )
  const input = { ...hiringRequest, postName: 'Vacant Lead', vacantPostId: 'vacant-lead' }
  expect(() => hireRequestFromSubmission(snapshot, 'lead', input)).toThrow(
    /studio_hire_lead_must_be_claude.*ruleException/
  )
  expect(
    hireRequestFromSubmission(snapshot, 'lead', { ...input, ruleException: exception })
  ).toMatchObject({ ruleException: exception, escalation: { toUser: true } })
})
it.each([false, true])(
  'routes an explicit exception to the user even when userSpecified=%s',
  (userSpecified) => {
    const f = fixture()
    const ticket = f.requests.requestHire(hiringLead, {
      ...hiringRequest,
      ruleException: { ...exception, userSpecified }
    })
    expect(ticket.hire).toMatchObject({
      ruleException: { ...exception, userSpecified },
      escalation: { toUser: true, reasons: ['system_rule_exception'] }
    })
    expect(f.approvals.list()[0].body).toContain(exception.reason)
    expect(f.approvals.list()[0].body).toContain(userSpecified ? '用户指定' : '特殊情况')
    expect(HireRequestSchema.parse(ticket.hire).ruleException?.reason).toBe(exception.reason)
  }
)
it('does not let the chief approve a system exception instead of the user', async () => {
  const f = fixture()
  f.directory.organizationUnits = (f.directory.organizationUnits ?? []).map((unit) =>
    unit.kind === 'group' && unit.parentId === null ? { ...unit, leadRoleId: 'hr' } : unit
  )
  expect(holdsChiefPost(organizationOf(f.directory), 'hr')).toBe(true)
  const ticket = f.requests.requestHire(hiringLead, { ...hiringRequest, ruleException: exception })
  const entry = f.approvals.list()[0]
  expect(() =>
    f.approvals.decide(
      { roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' },
      'hr'
    )
  ).toThrow()
  expect(f.hire).not.toHaveBeenCalled()
  f.approvals.decide({ roomId: entry.roomId, attentionId: entry.attentionId, decision: 'approve' })
  await vi.waitFor(() => expect(f.hire).toHaveBeenCalledOnce())
  expect(ticket.hire?.ruleException).toEqual(exception)
})
it('rejects empty or forged exception fields and preserves all five escalation reasons', () => {
  for (const ruleException of [
    { reason: ' ', userSpecified: false },
    { reason: 'why' },
    { reason: 'why', userSpecified: true, approved: true }
  ]) {
    expect(HireSubmissionSchema.safeParse({ ...hiringRequest, ruleException }).success).toBe(false)
  }
  expect(
    classifyHireEscalation({
      request: {
        ...hiringRequest,
        ruleException: exception,
        permissions: ['external_publish'],
        newSpend: true
      },
      systemsInUse: [],
      requesterIsChief: true
    })
  ).toEqual({
    toUser: true,
    reasons: [
      'new_system',
      'new_permission',
      'new_spend',
      'chief_requester',
      'system_rule_exception'
    ]
  })
})

it('keeps an exception user-only even if stored escalation metadata is absent', () => {
  const ticket = approvalTicket()
  ticket.hire = HireRequestSchema.parse({ ...hiringRequest, ruleException: exception })
  expect(ticketApprovalSource(ticket, ticket).operatorOnly).toBe(true)
})
it('publishes the exact shared hire schema and exception description through Room and native-session tools', async () => {
  const { StudioAgentSessionTools } = await import('../studio-messaging/studio-agent-session-tools')
  const { StudioAgentMessaging } = await import('../studio-messaging/studio-agent-messaging')
  const { roomTicketTools } = await import('../room-v2/room-v2-ticket-tools')
  const f = fixture()
  const role = f.directory.roles.find((entry) => entry.id === 'dev-lead')
  if (!role) {
    throw new Error('fixture role missing')
  }
  role.permissionSchemaVersion = 1
  role.permissions = { studio_request_hire: 'allow' }
  const organization = () => organizationOf(f.directory)
  const messaging = new StudioAgentMessaging({
    repository: f.repository,
    organization,
    route: vi.fn(),
    rooms: () => {
      throw new Error('not used')
    },
    grants: { issueGrant: vi.fn(), listGrants: () => [] }
  })
  const owner = new StudioAgentSessionTools({
    repository: f.repository,
    organization,
    tickets: () => f.tickets,
    messaging,
    approvals: f.approvals
  })
  const tools = owner.resolve({ agent: 'codex', sessionId: 'private', managedAgentId: 'lead' })
  const roomTool = roomTicketTools.find((entry) => entry.name === 'studio_request_hire')
  expect(tools?.definitions.find((entry) => entry.name === 'studio_request_hire')).toBe(roomTool)
  expect(roomTool?.description).toContain('ruleException')
  expect(JSON.stringify(roomTool?.inputSchema)).toContain('userSpecified')
  owner.close()
})

it('also prevents an Agent from deciding an exception on the legacy execution entry', async () => {
  const { StudioHiringDecisions } = await import('./studio-hiring-decisions')
  const f = fixture()
  const legacy = approvalTicket()
  legacy.hire = HireRequestSchema.parse({ ...hiringRequest, ruleException: exception })
  const decisions = new StudioHiringDecisions({
    store: f.kernel.tickets,
    tickets: f.tickets,
    organization: () => organizationOf(f.directory),
    hire: f.hire
  })
  expect(() =>
    decisions.decideApproved(
      legacy,
      { ticketId: legacy.ticketId, approve: true, note: 'chief approval' },
      { kind: 'agent', id: 'hr' }
    )
  ).toThrow('studio_hire_rule_exception_requires_user_approval')
  expect(f.hire).not.toHaveBeenCalled()
})
