import { afterEach, expect, it, vi } from 'vitest'
import { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import { startStudioTicketDeadlineInspection } from './studio-ticket-deadlines'
import { ticketDeadlineFixture } from './studio-ticket-deadlines.fixture'

const opened: ReturnType<typeof ticketDeadlineFixture>[] = []
function fixture() {
  const f = ticketDeadlineFixture()
  opened.push(f)
  return f
}
afterEach(() => {
  for (const f of opened.splice(0)) {
    f.close()
  }
})
const notes = (f: ReturnType<typeof fixture>, roomId = 'dev-room') =>
  f.rooms.listEvents(roomId).events.filter((event) => event.body?.startsWith('【工单期限｜'))

it('reminds the worker once after 48h without progress and never escalates the same stall', () => {
  const f = fixture()
  f.at(47)
  f.service.inspectDeadlines()
  expect(f.deliver).not.toHaveBeenCalled()
  f.at(48)
  f.service.inspectDeadlines()
  f.service.inspectDeadlines()
  f.at(200)
  f.service.inspectDeadlines()
  expect(f.deliver).toHaveBeenCalledTimes(1)
  expect(f.deliver.mock.calls[0]).toMatchObject([{ targetAgentIds: ['lead'] }, 'lead'])
  expect(notes(f)).toHaveLength(1)
  expect(notes(f, 'chief-room')).toHaveLength(0)
  expect(f.read().status).toBe('open')
})

it('reminds again only after real progress has stalled again', () => {
  const f = fixture()
  f.at(48)
  f.service.inspectDeadlines()
  f.service.linkTask(
    { kind: 'agent', agentId: 'lead', roomId: 'dev-room' },
    f.ticket.ticketId,
    'task'
  )
  f.at(95)
  f.service.inspectDeadlines()
  expect(f.deliver).toHaveBeenCalledTimes(1)
  f.at(96)
  f.service.inspectDeadlines()
  expect(f.deliver).toHaveBeenCalledTimes(2)
})

it('reminds the reviewer of a delivered ticket once at 48h without accepting it', () => {
  const f = fixture()
  f.service.deliver(
    { kind: 'agent', agentId: 'lead', roomId: 'dev-room' },
    { ticketId: f.ticket.ticketId, report: '已交付' }
  )
  f.deliver.mockClear()
  f.at(47)
  f.service.inspectDeadlines()
  expect(f.deliver).not.toHaveBeenCalled()
  f.at(48)
  f.service.inspectDeadlines()
  f.at(200)
  f.service.inspectDeadlines()
  expect(f.deliver).toHaveBeenCalledTimes(1)
  expect(f.deliver.mock.calls[0]).toMatchObject([{ targetAgentIds: ['chief'] }, 'chief'])
  expect(f.read().status).toBe('delivered')
})

it.each([false, true])('only auto-accepts configured routine reviews, never WP16 (%s)', (wp16) => {
  const f = fixture()
  f.kernel.tickets.update(f.ticket.ticketId, (t) => ({
    ...t,
    status: 'delivered',
    report: '旧版已交付',
    routine: { unitId: 'dev', routineId: 'daily', review: 'auto', scheduledFor: 1 },
    ...(wp16 ? { approvalOwner: 'wp16' as const } : {})
  }))
  f.at(72)
  f.service.inspectDeadlines()
  f.service.inspectDeadlines()
  expect(f.read().status).toBe(wp16 ? 'delivered' : 'accepted')
  // The automatic review never needs a reminder; a WP16 review gets its single one.
  expect(notes(f, 'chief-room')).toHaveLength(wp16 ? 1 : 0)
})

it.each(['vacant', 'disabled'] as const)(
  'immediately asks the superior once to reassign a %s post',
  (cause) => {
    const f = fixture()
    if (cause === 'disabled') {
      f.snapshot.agents[0]!.disabled = true
    } else {
      f.snapshot.agents[0]!.assignments = []
    }
    f.service.inspectDeadlines()
    f.service.inspectDeadlines()
    expect(f.deliver).toHaveBeenCalledTimes(1)
    expect(f.deliver.mock.calls[0]).toMatchObject([
      { body: expect.stringContaining('重新指派') },
      'chief'
    ])
    expect(f.read().status).toBe('open')
  }
)

it('skips stalled reminders while the original dispatch is waiting for quota', () => {
  const f = fixture()
  f.rooms.putDelivery({
    schemaVersion: 2,
    id: 'quota',
    roomId: 'dev-room',
    eventId: f.ticket.dispatch!.eventId,
    agentId: 'lead',
    attemptId: 'attempt',
    status: 'held',
    reason: 'quota_exhausted',
    updatedAt: f.ticket.updatedAt
  })
  f.at(48)
  f.service.inspectDeadlines()
  expect(f.service.isQuotaPaused(f.read())).toBe(true)
  expect(f.deliver).not.toHaveBeenCalled()
})

it('runs on the existing clock, keeps its deduplication and detaches on close', () => {
  const f = fixture()
  const ticks = new AutomationInspectionTicks()
  f.at(48)
  startStudioTicketDeadlineInspection(ticks, f.service)()
  const stop = startStudioTicketDeadlineInspection(ticks, f.service)
  expect(f.deliver).toHaveBeenCalledTimes(1)
  stop()
  f.at(200)
  ticks.pulse(60_000)
  expect(f.deliver).toHaveBeenCalledTimes(1)
})

it('does not inspect accepted tickets', () => {
  const f = fixture()
  f.kernel.tickets.update(f.ticket.ticketId, (t) => ({ ...t, status: 'accepted' }))
  f.at(100)
  f.service.inspectDeadlines()
  expect(f.deliver).not.toHaveBeenCalled()
})

it('falls back to an untargeted record when no Agent can receive the reminder', () => {
  const f = fixture()
  for (const roomId of ['dev-room', 'chief-room']) {
    for (const member of f.rooms.listMembers(roomId)) {
      f.rooms.putMember({ ...member, status: 'left', leftAt: '2026-11-07T00:00:00.000Z' })
    }
  }
  f.at(48)
  f.service.inspectDeadlines()
  f.service.inspectDeadlines()
  expect(notes(f)).toHaveLength(1)
  expect(notes(f)[0]?.targetAgentIds ?? []).toEqual([])
  expect(f.deliver).not.toHaveBeenCalled()
})

it('wakes a recipient once per pass for many stalled tickets, keeping each reminder on record', () => {
  const f = fixture()
  for (const ticketId of ['backlog-2', 'backlog-3']) {
    f.service.open({ ...f.ticket, ticketId, status: 'waiting', dispatch: null })
  }
  f.deliver.mockClear()
  f.at(48)
  f.service.inspectDeadlines()
  f.service.inspectDeadlines()
  expect(f.deliver).toHaveBeenCalledTimes(1)
  const [digest, agentId] = f.deliver.mock.calls[0]!
  expect(agentId).toBe('lead')
  expect(digest.body).toContain('【工单期限汇总｜3 张】')
  expect(notes(f)).toHaveLength(3)
  expect(notes(f).every((event) => !event.targetAgentIds)).toBe(true)
})

it.each([
  ['before the digest', 'deadline-digest'],
  ['after the digest', 'deadline-stalled']
] as const)('never loses a reminder when the pass stops %s', (_label, failingStep) => {
  const f = fixture()
  f.at(48)
  const post = f.service.post.bind(f.service)
  let fail = true
  const spy = vi.spyOn(f.service, 'post').mockImplementation((...args) => {
    if (fail && args[3].startsWith(failingStep)) {
      fail = false
      throw new Error('stopped mid-pass')
    }
    return post(...args)
  })
  expect(() => f.service.inspectDeadlines()).toThrow('stopped mid-pass')
  f.service.inspectDeadlines()
  f.service.inspectDeadlines()
  expect(f.deliver).toHaveBeenCalledOnce()
  expect(notes(f).length).toBeGreaterThan(0)
  spy.mockRestore()
})
