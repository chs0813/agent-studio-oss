import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import {
  RoomV2EventDraftSchema,
  RoomV2EventSchema,
  type RoomV2Event,
  type RoomV2Delivery
} from '../../shared/room-v2-types'
import { departmentDirectory, member, organizationOf, room } from './studio-ticket.fixture'
import { StudioTicketService } from './studio-ticket-service'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) {
    cleanup()
  }
})

function fixture(options: { devRoom?: boolean; devMembers?: string[]; chief?: boolean } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'agent-studio-tickets-'))
  const kernel = new CollaborationKernelRepository(join(folder, 'kernel.sqlite'))
  cleanups.push(() => {
    kernel.close()
    rmSync(folder, { recursive: true, force: true })
  })
  const events: RoomV2Event[] = []
  const deliveries: RoomV2Delivery[] = []
  const clock = { at: '2026-10-28T01:00:00.000Z' }
  const directory = departmentDirectory(options.devRoom === false ? null : 'dev-room')
  const organization = organizationOf(directory)
  if (options.chief) {
    const root = organization.organizationUnits.find((unit) => unit.id === 'root')!
    root.leadRoleId = 'chief'
    root.roomId = 'tank'
    organization.roles.push({
      id: 'chief',
      name: '总管',
      responsibilities: '',
      organizationUnitId: 'root',
      primaryAgentId: 'chair'
    })
    organization.agents.push({
      ...organization.agents[0]!,
      agentId: 'chair',
      assignments: [{ projectId: null, roleIds: ['chief'] }]
    })
  }
  const deliver = vi.fn(async () => undefined)
  const tickets = new StudioTicketService({
    store: kernel.tickets,
    rooms: {
      listDeliveries: (eventId) => deliveries.filter((delivery) => delivery.eventId === eventId),
      getEventById: (roomId, eventId) =>
        events.find((event) => event.roomId === roomId && event.id === eventId) ?? null,
      getRoom: (id) => (['dev-room', 'tank'].includes(id) ? room(id) : null),
      listMembers: (id) =>
        id === 'dev-room'
          ? (options.devMembers ?? ['lead']).map((agentId) => member(id, agentId))
          : [member(id, 'chair')],
      appendEvent: (input) => {
        const event = RoomV2EventSchema.parse({
          ...RoomV2EventDraftSchema.parse(input),
          sequence: events.length + 1
        })
        const existing = events.find((entry) => entry.id === event.id)
        if (existing) {
          return { event: existing, replayed: true }
        }
        events.push(event)
        return { event, replayed: false }
      }
    },
    organization: () => organization,
    deliver,
    now: () => new Date(clock.at)
  })
  return { tickets, events, deliveries, deliver, organization, clock }
}

const memo = {
  conclusion: '做',
  disagreements: [],
  departments: [],
  approval: { needsOperator: false, reason: '常规' },
  items: [
    { title: '排期工具', department: '开发部', goal: '定时发布', acceptance: '能定时' },
    { title: '选题库', department: '自媒体部', goal: '30 条', acceptance: '30 条可用' }
  ]
}
const lead = { kind: 'agent', roomId: 'dev-room', agentId: 'lead' } as const
const chair = { kind: 'agent', roomId: 'tank', agentId: 'chair' } as const

describe('department tickets', () => {
  it('sends memo items to existing departments and keeps the rest waiting', () => {
    const f = fixture()
    const opened = f.tickets.openFromMemo({
      roomId: 'tank',
      eventId: 'memo',
      moderatorAgentId: 'chair',
      memo
    })
    expect(opened.map((t) => [t.department, t.status, t.waitingReason])).toEqual([
      ['开发部', 'open', null],
      ['自媒体部', 'waiting', 'department_missing']
    ])
    expect(f.events).toHaveLength(1)
    expect(f.events[0]).toMatchObject({ roomId: 'dev-room', targetAgentIds: ['lead'] })
    expect(f.events[0]?.body).toContain('studio_deliver_ticket')
    expect(f.deliver).toHaveBeenCalledWith(f.events[0], 'lead')
    // Approving the same memo again opens nothing new.
    f.tickets.openFromMemo({ roomId: 'tank', eventId: 'memo', moderatorAgentId: 'chair', memo })
    expect(f.tickets.list()).toHaveLength(2)
    expect(f.events).toHaveLength(1)
  })

  it('waits for the department Room, then dispatches once it exists', () => {
    const f = fixture({ devRoom: false })
    const [ticket] = f.tickets.openFromMemo({
      roomId: 'tank',
      eventId: 'memo',
      moderatorAgentId: 'chair',
      memo: { ...memo, items: memo.items.slice(0, 1) }
    })
    expect(ticket?.waitingReason).toBe('room_missing')
    const unit = f.organization.organizationUnits[1]!
    unit.roomId = 'dev-room'
    expect(f.tickets.dispatchWaiting()[0]?.status).toBe('open')
  })

  it('escalates a ticket to a department that stays missing for a day, once', () => {
    const f = fixture()
    f.tickets.openFromMemo({ roomId: 'tank', eventId: 'memo', moderatorAgentId: 'chair', memo })
    f.clock.at = '2026-10-28T12:00:00.000Z'
    expect(f.tickets.dispatchWaiting().map((t) => t.status)).toEqual(['waiting'])
    f.clock.at = '2026-10-29T02:00:00.000Z'
    const [swept] = f.tickets.dispatchWaiting()
    expect(swept).toMatchObject({ department: '自媒体部', status: 'escalated' })
    const notices = f.events.filter((event) => event.body?.includes('工单无人接收'))
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ roomId: 'tank', targetAgentIds: ['chair'] })
    expect(f.tickets.dispatchWaiting()).toHaveLength(0)
  })

  it("hands an open ticket to the post's new primary holder", () => {
    const f = fixture({ devMembers: ['lead', 'heir'] })
    const [ticket] = f.tickets.openFromMemo({
      roomId: 'tank',
      eventId: 'memo',
      moderatorAgentId: 'chair',
      memo: { ...memo, items: memo.items.slice(0, 1) }
    })
    const heir = { kind: 'agent', roomId: 'dev-room', agentId: 'heir' } as const
    expect(() => f.tickets.deliver(heir, { ticketId: ticket!.ticketId, report: 'x' })).toThrow(
      'studio_ticket_deliver_denied'
    )
    const post = f.organization.roles.find((role) => role.id === 'dev-lead')!
    post.primaryAgentId = 'heir'
    f.organization.agents.push({
      agentId: 'heir',
      displayName: 'heir',
      system: 'codex',
      workspaceId: 'folder',
      assignments: [{ projectId: null, roleIds: ['dev-lead'] }]
    })
    expect(
      f.tickets.deliver(heir, { ticketId: ticket!.ticketId, report: '接手完成' })
    ).toMatchObject({ status: 'delivered', dispatch: { leadAgentId: 'heir' } })
  })

  it('lets only the lead deliver and only the requester review; returns go back to the lead', () => {
    const f = fixture()
    const [ticket] = f.tickets.openFromMemo({
      roomId: 'tank',
      eventId: 'memo',
      moderatorAgentId: 'chair',
      memo: { ...memo, items: memo.items.slice(0, 1) }
    })
    const id = ticket!.ticketId
    expect(() => f.tickets.deliver(chair, { ticketId: id, report: 'done' })).toThrow(
      'studio_ticket_deliver_denied'
    )
    f.tickets.deliver(lead, { ticketId: id, report: '已完成，分支 feat/x' })
    expect(f.events.at(-1)).toMatchObject({ roomId: 'tank', targetAgentIds: ['chair'] })
    expect(() => f.tickets.review(lead, { ticketId: id, verdict: 'accept' })).toThrow(
      'studio_ticket_review_denied'
    )
    expect(() => f.tickets.review(chair, { ticketId: id, verdict: 'return' })).toThrow(
      'studio_ticket_return_note_required'
    )
    const returned = f.tickets.review(chair, { ticketId: id, verdict: 'return', note: '缺测试' })
    expect(returned).toMatchObject({ status: 'open', returns: 1 })
    expect(f.events.at(-1)?.body).toContain('上次交付被退回（第 1 次）：缺测试')
    f.tickets.deliver(lead, { ticketId: id, report: '补了测试' })
    expect(f.tickets.review(chair, { ticketId: id, verdict: 'accept' }).status).toBe('accepted')
    // The verdict starts the lead's next turn too.
    expect(f.events.at(-1)).toMatchObject({ roomId: 'dev-room', targetAgentIds: ['lead'] })
    expect(f.events.at(-1)?.body).toContain('工单已验收')
  })

  it('escalates to the operator after too many returns', () => {
    const f = fixture()
    const [ticket] = f.tickets.openFromMemo({
      roomId: 'tank',
      eventId: 'memo',
      moderatorAgentId: 'chair',
      memo: { ...memo, items: memo.items.slice(0, 1) }
    })
    const id = ticket!.ticketId
    for (let round = 0; round < 3; round += 1) {
      f.tickets.deliver(lead, { ticketId: id, report: `第 ${round + 1} 版` })
      f.tickets.review(chair, { ticketId: id, verdict: 'return', note: '还不行' })
    }
    expect(f.tickets.list()[0]?.status).toBe('escalated')
    const told = f.events.filter((event) => event.body?.startsWith('工单已上报用户'))
    expect(told.map((event) => [event.roomId, event.targetAgentIds])).toEqual([
      ['dev-room', undefined],
      ['tank', undefined]
    ])
    expect(f.tickets.review({ kind: 'operator' }, { ticketId: id, verdict: 'accept' }).status).toBe(
      'accepted'
    )
  })

  it('records member tasks the lead creates for an open ticket', () => {
    const f = fixture()
    const [ticket] = f.tickets.openFromMemo({
      roomId: 'tank',
      eventId: 'memo',
      moderatorAgentId: 'chair',
      memo: { ...memo, items: memo.items.slice(0, 1) }
    })
    f.tickets.linkTask(lead, ticket!.ticketId, 'contract-1')
    f.tickets.linkTask(lead, ticket!.ticketId, 'contract-1')
    expect(f.tickets.list()[0]?.taskContractIds).toEqual(['contract-1'])
    expect(() => f.tickets.linkTask(chair, ticket!.ticketId, 'contract-2')).toThrow(
      'studio_ticket_link_denied'
    )
  })

  it('accepts a routine run set to review itself as soon as its lead reports', () => {
    const f = fixture({ chief: true })
    const at = '2026-10-28T00:00:00.000Z'
    const opened = f.tickets.open({
      schemaVersion: 1,
      ticketId: 'ticket-routine',
      kind: 'routine',
      routine: { unitId: 'dev', routineId: 'weekly', review: 'auto', scheduledFor: 1 },
      hire: null,
      staffing: null,
      parentTicketId: null,
      title: '每周巡检',
      goal: '检查',
      acceptance: '汇报',
      priority: 'normal',
      department: '开发部',
      unitId: 'dev',
      projectId: null,
      requester: { kind: 'operator' },
      source: { kind: 'routine', unitId: 'dev', routineId: 'weekly' },
      status: 'waiting',
      waitingReason: 'department_missing',
      returns: 0,
      dispatch: null,
      report: null,
      reviewNote: null,
      taskContractIds: [],
      createdAt: at,
      updatedAt: at
    })
    expect(opened.status).toBe('open')
    expect(f.tickets.deliver(lead, { ticketId: 'ticket-routine', report: '正常' }).status).toBe(
      'accepted'
    )
  })
})

it('retains the original routine while its dispatch waits for quota, then accepts its delivery', () => {
  const f = fixture()
  const [opened] = f.tickets.openFromMemo({
    roomId: 'tank',
    eventId: 'quota-routine',
    moderatorAgentId: 'chair',
    memo
  })
  const routine = {
    ...opened!,
    kind: 'routine' as const,
    routine: {
      unitId: opened!.unitId!,
      routineId: 'daily',
      review: 'manual' as const,
      scheduledFor: 1
    }
  }
  const original = f.tickets.open({
    ...routine,
    ticketId: 'quota-routine',
    status: 'waiting',
    dispatch: null
  })
  f.deliveries.push({
    schemaVersion: 2,
    id: 'quota-delivery',
    roomId: 'dev-room',
    eventId: original.dispatch!.eventId,
    agentId: 'lead',
    attemptId: 'quota-attempt',
    status: 'held',
    executionState: 'started',
    reason: 'quota_exhausted',
    updatedAt: f.clock.at
  })
  expect(f.tickets.supersedeRoutine(original.ticketId, 'replace after a day')).toBe(false)
  expect(f.tickets.list().find((ticket) => ticket.ticketId === original.ticketId)?.status).toBe(
    'open'
  )
  const delivered = f.tickets.deliver(lead, {
    ticketId: original.ticketId,
    report: '恢复额度后在原单完成'
  })
  expect(delivered.ticketId).toBe(original.ticketId)
  expect(delivered.status).toBe('delivered')
})

it.each([false, true])(
  'delivers a department three-line routine report to its chief (legacy operator requester %s)',
  (legacy) => {
    const f = fixture({ chief: true })
    const requester = f.tickets.requesterForRoutine('dev')
    expect(requester).toEqual({ kind: 'agent', roomId: 'tank', agentId: 'chair' })
    const [seed] = f.tickets.openFromMemo({
      roomId: 'tank',
      eventId: 'seed-three-lines',
      moderatorAgentId: 'chair',
      memo
    })
    const ticket = f.tickets.open({
      ...seed!,
      ticketId: 'daily-three-lines',
      kind: 'routine',
      requester: legacy ? { kind: 'operator' } : requester,
      routine: { unitId: 'dev', routineId: 'daily', review: 'manual', scheduledFor: 1 },
      status: 'waiting',
      dispatch: null
    })
    const report = '完成了额度恢复修复 89b200d258\n卡点 无\n明日先做安装后验证'
    f.tickets.deliver(lead, { ticketId: ticket.ticketId, report })
    expect(f.events.at(-1)).toMatchObject({
      roomId: 'tank',
      targetAgentIds: ['chair'],
      sourceRef: { kind: 'ticket', id: ticket.ticketId }
    })
    expect(f.events.at(-1)?.body).toContain(report)
  }
)

it.each(['manual', 'auto'] as const)(
  'delivers an operator routine with a vacant supervisor (%s review)',
  (review) => {
    const f = fixture()
    const [seed] = f.tickets.openFromMemo({
      roomId: 'tank',
      eventId: 'vacant-seed',
      moderatorAgentId: 'chair',
      memo
    })
    const ticket = f.tickets.open({
      ...seed!,
      ticketId: 'vacant-routine',
      kind: 'routine',
      requester: { kind: 'operator' },
      routine: { unitId: 'dev', routineId: 'daily', review, scheduledFor: 1 },
      status: 'waiting',
      dispatch: null
    })
    expect(() => f.tickets.requesterForRoutine('dev')).toThrow(
      'studio_routine_supervisor_unavailable'
    )
    expect(
      f.tickets.deliver(lead, { ticketId: ticket.ticketId, report: '完成\n无\n继续' })
    ).toMatchObject({
      requester: { kind: 'operator' },
      status: review === 'auto' ? 'accepted' : 'delivered',
      report: '完成\n无\n继续'
    })
  }
)
