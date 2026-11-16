import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Member } from '../../shared/room-v2-types'
import type { OrganizationUnit } from '../../shared/managed-agent-structure-types'
import { StudioTicketRequests } from './studio-ticket-requests'
import { departmentDirectory, member, organizationOf } from './studio-ticket.fixture'
import type { StudioToolEntitlement } from '../studio-messaging/studio-permission-execution'

const hireFields = {
  responsibilities: '负责回归测试',
  modelTier: 'standard',
  permissions: ['department'],
  expectedUsage: '每周约 3 张工单',
  newSpend: false
} as const

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup()
  }
})

function fixture(options: { thinkTank?: boolean } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'agent-studio-requests-'))
  const kernel = new CollaborationKernelRepository(join(folder, 'kernel.sqlite'))
  cleanups.push(() => {
    kernel.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const directory = departmentDirectory('dev-room')
  const tank: OrganizationUnit = {
    id: 'tank',
    name: '智囊团',
    kind: 'team',
    parentId: 'root',
    leadRoleId: 'tank-chair',
    roomId: 'tank-room',
    function: 'think_tank'
  }
  directory.organizationUnits = [
    ...(directory.organizationUnits ?? []).map((unit) =>
      unit.id === 'root' ? { ...unit, leadRoleId: 'chief-post', roomId: 'chief-room' } : unit
    ),
    ...(options.thinkTank === false ? [] : [tank]),
    {
      id: 'bd',
      name: '商业开发部',
      kind: 'department',
      parentId: 'root',
      leadRoleId: 'bd-lead',
      roomId: 'bd-room',
      function: 'business_development'
    }
  ]
  directory.roles = [
    ...directory.roles,
    { id: 'tank-chair', name: '主持人', responsibilities: '', organizationUnitId: 'tank' },
    { id: 'bd-lead', name: '商业开发经理', responsibilities: '', organizationUnitId: 'bd' },
    { id: 'chief-post', name: '总管', responsibilities: '', organizationUnitId: 'root' }
  ]
  directory.profiles = [
    ...directory.profiles,
    {
      agentId: 'scout',
      revision: 1,
      assignments: [{ projectId: null, roleIds: ['bd-lead'], responsibilities: '' }]
    },
    {
      agentId: 'ceo',
      revision: 1,
      assignments: [{ projectId: null, roleIds: ['chief-post'], responsibilities: '' }]
    }
  ]
  const tankMembers: RoomV2Member[] = [
    { ...member('tank-room', 'chair'), role: 'moderator' },
    member('tank-room', 'critic'),
    member('tank-room', 'analyst')
  ]
  const post = vi.fn()
  const hire = vi.fn<
    () =>
      | { agentId: string; displayName: string }
      | Promise<{ agentId: string; displayName: string }>
  >(() => ({ agentId: 'new', displayName: '开发部 · 测试 · Codex' }))
  let now = new Date('2026-10-28T00:00:00.000Z')
  const requests = new StudioTicketRequests({
    store: kernel.tickets,
    tickets: { post },
    rooms: {
      listMembers: (roomId) =>
        roomId === 'tank-room'
          ? tankMembers
          : roomId === 'chief-room'
            ? [member('chief-room', 'ceo')]
            : []
    },
    organization: () => organizationOf(directory),
    hire,
    now: () => now
  })
  return {
    requests,
    post,
    hire,
    advance: (days: number) => (now = new Date(now.getTime() + days * 86400000))
  }
}

const proposal = (title: string) => ({
  title,
  opportunity: '小红书家居号',
  evidence: '同类账号增长数据',
  investment: '每天 1 条内容',
  successCriteria: '两周 1000 粉'
})
const scout = { kind: 'agent', roomId: 'bd-room', agentId: 'scout' } as const
const lead = { kind: 'agent', roomId: 'dev-room', agentId: 'lead' } as const

it('accepts a current global proposal role while retaining original proposal limits and reviewer', () => {
  const f = fixture()
  const entitlement: StudioToolEntitlement = {
    source: 'role',
    agentId: 'lead',
    permissionId: 'studio_submit_proposal',
    projectId: null,
    policyRevision: 1,
    isCurrent: () => true
  }
  const ticket = f.requests.submitProposal(lead, proposal('Role proposal'), entitlement)
  // Proposals reach the 总管 first; the think tank no longer receives them directly.
  expect(ticket.dispatch).toMatchObject({ roomId: 'chief-room', leadAgentId: 'ceo' })
  expect(ticket.requester).toMatchObject({ agentId: 'lead' })
  expect(f.post).toHaveBeenCalledWith(
    'chief-room',
    'ceo',
    expect.anything(),
    'proposal',
    expect.stringContaining('lead提交了商机提案')
  )
  for (const invalid of [
    { ...entitlement, projectId: 'project' },
    { ...entitlement, isCurrent: () => false }
  ]) {
    expect(() => f.requests.submitProposal(lead, proposal('Invalid'), invalid)).toThrow(
      'studio_proposal_not_business_development'
    )
  }
  f.requests.submitProposal(lead, proposal('Another'), entitlement)
  f.requests.submitProposal(lead, proposal('Third'), entitlement)
  expect(() => f.requests.submitProposal(lead, proposal('Over limit'), entitlement)).toThrow(
    'studio_proposal_weekly_limit'
  )
  expect(() => f.requests.submitProposal(lead, proposal('Legacy'))).toThrow(
    'studio_proposal_not_business_development'
  )
})
const chair = { kind: 'agent', roomId: 'tank-room', agentId: 'chair' } as const

describe('requests to the think tank', () => {
  it('sends each proposal to the 总管 first, three a week, and never straight to the think tank', () => {
    const f = fixture()
    f.requests.submitProposal(scout, proposal('家居号'))
    expect(f.post).toHaveBeenCalledWith(
      'chief-room',
      'ceo',
      expect.objectContaining({ kind: 'proposal' }),
      'proposal',
      expect.stringContaining('智囊团不是审批方')
    )
    expect(f.post.mock.calls.some((call) => call[0] === 'tank-room')).toBe(false)
    f.requests.submitProposal(scout, proposal('宠物号'))
    f.requests.submitProposal(scout, proposal('数码号'))
    expect(() => f.requests.submitProposal(scout, proposal('第四个'))).toThrow(
      'studio_proposal_weekly_limit'
    )
    f.advance(8)
    expect(() => f.requests.submitProposal(scout, proposal('下周的'))).not.toThrow()
    expect(() => f.requests.submitProposal(lead, proposal('不是商业开发'))).toThrow(
      'studio_proposal_not_business_development'
    )
  })

  it('sends a hire request to the moderator, who alone decides it', async () => {
    const f = fixture()
    const ticket = f.requests.requestHire(lead, {
      postName: '测试',
      system: 'codex',
      roleTemplateId: 'edict.xingbu',
      reason: '每个工单都要回归测试',
      ...hireFields
    })
    expect(f.post).toHaveBeenLastCalledWith(
      'tank-room',
      'chair',
      expect.objectContaining({ kind: 'hire' }),
      'hire',
      expect.stringContaining('studio_decide_hire')
    )
    expect(() => f.requests.decideHire(lead, { ticketId: ticket.ticketId, approve: true })).toThrow(
      'studio_hire_decision_denied'
    )
    const decided = await f.requests.decideHire(chair, { ticketId: ticket.ticketId, approve: true })
    expect(f.hire).toHaveBeenCalledOnce()
    expect(decided).toMatchObject({
      status: 'accepted',
      report: expect.stringContaining('已招聘：开发部 · 测试 · Codex')
    })
    expect(f.post).toHaveBeenLastCalledWith(
      'dev-room',
      'lead',
      expect.anything(),
      'hire-decided',
      expect.stringContaining('已加入本部门')
    )
    expect(() =>
      f.requests.decideHire(chair, { ticketId: ticket.ticketId, approve: true })
    ).toThrow('studio_hire_decision_denied')
  })

  it('refuses requests while no think tank is set up', () => {
    const f = fixture({ thinkTank: false })
    expect(() =>
      f.requests.requestHire(lead, { postName: 'x', system: 'codex', reason: 'y', ...hireFields })
    ).toThrow('studio_think_tank_unavailable')
  })
})

it('keeps the hire open while preparing and admits only one concurrent decision', async () => {
  const f = fixture()
  let finish = (_value: { agentId: string; displayName: string }) => {}
  f.hire.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve
    })
  )
  const ticket = f.requests.requestHire(lead, {
    postName: '测试',
    system: 'codex',
    reason: '补充测试',
    ...hireFields
  })
  const first = f.requests.decideHire(chair, { ticketId: ticket.ticketId, approve: true })
  expect(() => f.requests.decideHire(chair, { ticketId: ticket.ticketId, approve: true })).toThrow(
    'studio_hire_decision_in_progress'
  )
  expect(f.hire).toHaveBeenCalledTimes(1)
  finish({ agentId: 'new', displayName: '测试员' })
  await expect(first).resolves.toMatchObject({ status: 'accepted' })
})
