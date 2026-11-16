import { afterEach, describe, expect, it } from 'vitest'
import { classifyHireEscalation, HireRequestSchema } from '../../shared/studio-hire-request'
import { hiredAgentMismatches } from './studio-hire-readback'
import { hireRequestFromSubmission } from './studio-hire-submission'
import { departmentDirectory, organizationOf } from './studio-ticket.fixture'
import {
  ticketApprovalsFixture,
  hiringLead,
  hiringRequest
} from './studio-ticket-approvals.fixture'
import { StudioApprovalPolicyOwner } from '../studio-messaging/studio-approval-policy-owner'

const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((close) => close()))

const base = { system: 'codex', permissions: ['department'], newSpend: false } as const
const classify = (
  request: Partial<Parameters<typeof classifyHireEscalation>[0]['request']>,
  requesterIsChief = false
) =>
  classifyHireEscalation({
    request: { ...base, ...request },
    systemsInUse: ['codex', 'claude'],
    requesterIsChief
  })

describe('tiered hiring approval (user rule 2026-10-30, strong tier revised to 总管)', () => {
  it('leaves a standard, in-department request on an existing system with the 总管', () => {
    expect(classify({})).toEqual({ toUser: false, reasons: [] })
  })

  it.each([
    ['a new system', { system: 'hermes' } as const, false, 'new_system'],
    ['a new permission', { permissions: ['external_publish'] } as const, false, 'new_permission'],
    ['new spend', { newSpend: true }, false, 'new_spend'],
    ['the 总管 own request', {}, true, 'chief_requester']
  ] as const)('sends %s to the user', (_label, request, chief, reason) => {
    expect(classify(request, chief)).toEqual({ toUser: true, reasons: [reason] })
  })
})

function routeOf(f: ReturnType<typeof ticketApprovalsFixture>, ticketId: string) {
  for (const roomId of ['dev-room', 'tank-room', 'eff-room']) {
    const event = f.repository
      .listEvents(roomId, { limit: 200 })
      .events.find(
        (entry) =>
          entry.approvalRecord &&
          entry.approvalRecord.requestId.length > 0 &&
          entry.body?.includes(ticketId)
      )
    if (event?.approvalRecord) {
      return event.approvalRecord
    }
  }
  return undefined
}

describe('hire requests through the approval owner', () => {
  it('routes a standard-tier request to a superior and a strong-tier one the same way', () => {
    for (const modelTier of ['standard', 'strong'] as const) {
      const f = ticketApprovalsFixture('superior')
      cleanups.push(f.close)
      // The department lead reports to the post held by `hr`, standing in for the 总管.
      f.directory.roles = f.directory.roles.map((role) =>
        role.id === 'dev-lead' ? { ...role, managerRoleId: 'hr' } : role
      )
      const ticket = f.requests.requestHire(hiringLead, { ...hiringRequest, modelTier })
      expect(ticket.hire?.escalation).toEqual({ toUser: false, reasons: [] })
      expect(routeOf(f, ticket.ticketId)?.route).toMatchObject({
        mode: 'superior',
        approverId: 'hr'
      })
    }
  })

  it.each([
    ['new system', { system: 'hermes' }],
    ['new permission', { permissions: ['cross_department_write'] }],
    ['new spend', { newSpend: true }]
  ] as const)('sends a %s request to the user even under a superior policy', (_label, change) => {
    const f = ticketApprovalsFixture('superior')
    cleanups.push(f.close)
    f.directory.roles = f.directory.roles.map((role) =>
      role.id === 'dev-lead' ? { ...role, managerRoleId: 'hr' } : role
    )
    const ticket = f.requests.requestHire(hiringLead, { ...hiringRequest, ...change })
    expect(ticket.hire?.escalation?.toUser).toBe(true)
    expect(routeOf(f, ticket.ticketId)?.route.mode).toBe('operator')
  })

  it.each([
    'postName',
    'responsibilities',
    'system',
    'modelTier',
    'permissions',
    'expectedUsage',
    'reason',
    'newSpend'
  ] as const)('refuses a request without %s and files nothing', (field) => {
    const f = ticketApprovalsFixture('superior')
    cleanups.push(f.close)
    const { [field]: _omitted, ...rest } = hiringRequest
    expect(() => f.requests.requestHire(hiringLead, rest)).toThrow()
    expect(f.kernel.tickets.list().filter((entry) => entry.kind === 'hire')).toEqual([])
  })

  it('never lets the requester approve their own request', () => {
    const f = ticketApprovalsFixture('superior')
    cleanups.push(f.close)
    const owner = new StudioApprovalPolicyOwner({
      repository: f.repository,
      organization: () => organizationOf(f.directory),
      forwardToPrivate: async () => undefined
    })
    const record = owner.prepare({
      category: 'hiring',
      agentId: 'lead',
      roomId: 'dev-room',
      requestId: 'self',
      reviewerAgentId: 'lead'
    })
    expect(
      owner.canDecide(
        { ...record, route: { ...record.route, mode: 'superior', approverId: 'lead' } },
        'lead'
      )
    ).toBe(false)
  })
})

describe('read-back after an approved hire', () => {
  const snapshot = () => {
    const f = ticketApprovalsFixture()
    cleanups.push(f.close)
    f.directory.roles.push({
      id: 'post-a',
      name: 'Analyst',
      responsibilities: '',
      organizationUnitId: 'dev'
    })
    f.directory.profiles.push({
      agentId: 'hired',
      revision: 1,
      modelTier: 'standard',
      assignments: [{ projectId: null, roleIds: ['post-a'], responsibilities: '' }]
    })
    const org = organizationOf(f.directory)
    return {
      ...org,
      agents: org.agents.map((agent) =>
        agent.agentId === 'hired' ? { ...agent, modelTier: 'standard' as const } : agent
      )
    }
  }
  const hire = HireRequestSchema.parse(hiringRequest)

  it('passes when system, tier and post match the request', () => {
    expect(hiredAgentMismatches(snapshot(), hire, 'hired')).toEqual([])
  })

  it('warns with each difference when they do not', () => {
    expect(
      hiredAgentMismatches(snapshot(), { ...hire, modelTier: 'strong', system: 'claude' }, 'hired')
    ).toEqual(['系统：申请 claude，实际 codex', '档位：申请 strong，实际 standard'])
    expect(hiredAgentMismatches(snapshot(), hire, 'missing')).toEqual([
      '新 Agent 未出现在组织目录中'
    ])
  })

  it('puts the warning in the decided ticket report when the new Agent does not read back', async () => {
    const f = ticketApprovalsFixture('auto')
    cleanups.push(f.close)
    const ticket = f.requests.requestHire(hiringLead, hiringRequest)
    await expect
      .poll(() => f.kernel.tickets.get(ticket.ticketId)?.report ?? '')
      .toContain('读回校验不一致')
  })
})

describe('a hire for a post that already stands vacant', () => {
  const submission = {
    postName: '测试员',
    responsibilities: '写代码',
    system: 'codex',
    modelTier: 'standard',
    permissions: ['department'],
    expectedUsage: '每天',
    reason: '岗位空缺',
    newSpend: false
  }
  const snapshot = () => {
    const organization = organizationOf(departmentDirectory('dev-room'))
    const vacantPost = {
      id: 'dev-qa',
      name: '测试员',
      responsibilities: '',
      organizationUnitId: 'dev'
    }
    return { ...organization, roles: [...organization.roles, vacantPost] }
  }

  it('is refused until it names the vacant post, so the post is never duplicated', () => {
    expect(() => hireRequestFromSubmission(snapshot(), 'lead', submission)).toThrow(
      'studio_hire_vacant_post_exists: set vacantPostId to dev-qa'
    )
    expect(
      hireRequestFromSubmission(snapshot(), 'lead', { ...submission, vacantPostId: 'dev-qa' })
        .vacantPostId
    ).toBe('dev-qa')
  })

  it('is refused when the named post is taken, missing or has another name', () => {
    for (const vacantPostId of ['dev-lead', 'dev-eng', 'nowhere']) {
      expect(() =>
        hireRequestFromSubmission(snapshot(), 'lead', { ...submission, vacantPostId })
      ).toThrow('studio_hire_vacant_post_invalid')
    }
  })

  it('still adds a new post when no vacant post has that name', () => {
    expect(
      hireRequestFromSubmission(snapshot(), 'lead', { ...submission, postName: '测试' }).postName
    ).toBe('测试')
  })
})

describe('the system a hire may use', () => {
  const submission = {
    postName: '新岗位',
    responsibilities: '执行',
    system: 'codex',
    modelTier: 'standard',
    permissions: ['department'],
    expectedUsage: '每天',
    reason: '缺人',
    newSpend: false
  }
  const snapshot = () => organizationOf(departmentDirectory('dev-room'))

  it('keeps executors off Claude, since department leads are the only Claude Agents', () => {
    expect(hireRequestFromSubmission(snapshot(), 'lead', submission).system).toBe('codex')
    expect(() =>
      hireRequestFromSubmission(snapshot(), 'lead', { ...submission, system: 'claude' })
    ).toThrow('studio_hire_executor_must_not_be_claude')
  })
})
