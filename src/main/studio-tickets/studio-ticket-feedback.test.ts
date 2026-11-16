import { afterEach, expect, it, vi } from 'vitest'
import { StudioTicketSchema } from '../../shared/studio-ticket'
import { member, organizationOf } from './studio-ticket.fixture'
import { ticketApprovalsFixture } from './studio-ticket-approvals.fixture'
import { StudioTicketFeedback } from './studio-ticket-feedback'
import { observeStudioTicketFeedback } from './studio-ticket-feedback-observations'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const close of cleanups.splice(0)) {
    close()
  }
})
function fixture() {
  const f = ticketApprovalsFixture()
  f.repository.putMember(member('dev-room', 'eng'))
  let now = new Date('2026-11-01T00:00:00.000Z')
  let changed = () => {}
  const unsubscribe = vi.fn()
  const feedback = new StudioTicketFeedback({
    store: f.kernel.tickets,
    rooms: f.repository,
    organization: () => organizationOf(f.directory),
    now: () => now,
    subscribeOrganization: (listener) => {
      changed = listener
      return unsubscribe
    }
  })
  cleanups.push(() => {
    feedback.close()
    f.close()
  })
  const ticket = StudioTicketSchema.parse({
    schemaVersion: 1,
    ticketId: 'work',
    kind: 'work',
    parentTicketId: null,
    title: 'Work',
    goal: 'Goal',
    acceptance: 'Result',
    priority: 'normal',
    department: '开发部',
    unitId: 'dev',
    assignee: { kind: 'role', roleId: 'dev-eng' },
    projectId: null,
    requester: { kind: 'operator' },
    source: { kind: 'user' },
    status: 'waiting',
    waitingReason: 'post_vacant',
    returns: 0,
    dispatch: null,
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    feedbackRoutes: [
      { id: 'created', event: 'ticket_created', targetRoleIds: ['dev-eng'] },
      { id: 'wait', event: 'execution_blocked', targetRoleIds: ['dev-lead'], afterSeconds: 60 }
    ]
  })
  const notices = () =>
    f.repository
      .listEvents('dev-room', { limit: 100 })
      .events.filter((event) => event.actor.kind === 'system')
  return {
    ...f,
    ticket,
    feedback,
    unsubscribe,
    notices,
    changed: () => changed(),
    advance: () => {
      now = new Date(now.getTime() + 60_000)
    }
  }
}

it('records delayed lifecycle feedback once through the original Room without waking a model', () => {
  const f = fixture()
  f.kernel.tickets.create(f.ticket)
  const pending = vi.fn()
  f.feedback.onPending = pending
  f.feedback.start()
  expect(f.notices()).toHaveLength(1)
  expect(f.notices()[0].subjectAgentId).toBe('lead')
  expect(f.feedback.hasPendingFeedback()).toBe(true)
  expect(pending).toHaveBeenCalled()
  f.advance()
  f.feedback.reconcile()
  f.feedback.reconcile()
  expect(f.notices()).toHaveLength(2)
  expect(f.feedback.hasPendingFeedback()).toBe(false)
  expect(f.deliver).not.toHaveBeenCalled()
  f.feedback.close()
  expect(f.unsubscribe).toHaveBeenCalledTimes(1)
  f.kernel.tickets.update('work', (current) => ({ ...current, status: 'accepted' }))
  expect(f.notices()).toHaveLength(2)
})

it('resolves delayed recipients from current posts and skips vacant superiors to the operator', () => {
  const f = fixture()
  f.kernel.tickets.create(f.ticket)
  f.feedback.start()
  f.directory.profiles = f.directory.profiles.map((profile) => ({
    ...profile,
    assignments: profile.assignments.map((assignment) => ({
      ...assignment,
      roleIds: assignment.roleIds.filter((id) => id !== 'dev-lead')
    }))
  }))
  f.advance()
  f.changed()
  const notice = f.notices().at(-1)
  expect(notice).toBeDefined()
  expect(notice?.body).not.toContain('通知没有送达')
  expect(notice?.subjectAgentId).toBeUndefined()
  expect(f.deliver).not.toHaveBeenCalled()
})

it('does not claim execution from a configured workflow reference or silence', () => {
  const f = fixture()
  const observations = observeStudioTicketFeedback({
    ticket: {
      ...f.ticket,
      status: 'open',
      waitingReason: null,
      execution: {
        mode: 'workflow',
        workflowId: 'method',
        definitionVersion: 1,
        workflowRunId: 'configured'
      }
    },
    dispatchEvent: null,
    execution: null
  })
  expect(observations.map((item) => item.event)).toEqual(['ticket_created'])
})

it('reaches a post holder who is outside the ticket Room through their own unit Room', () => {
  const f = fixture()
  f.repository.putMember({ ...member('dev-room', 'lead'), status: 'left' })
  f.repository.putMember(member('eff-room', 'lead'))
  f.directory.roles = f.directory.roles.map((role) =>
    role.id === 'dev-lead' ? { ...role, organizationUnitId: 'eff' } : role
  )
  f.kernel.tickets.create(f.ticket)
  f.feedback.start()
  f.advance()
  f.feedback.reconcile()
  f.feedback.reconcile()
  const own = f.repository
    .listEvents('eff-room', { limit: 100 })
    .events.filter((event) => event.actor.kind === 'system')
  expect(own).toHaveLength(2)
  expect(new Set(own.map((event) => event.id)).size).toBe(2)
  expect(own[0].subjectAgentId).toBe('lead')
  expect(own[0].body).not.toContain('通知岗位暂不可达')
  expect(f.notices().some((event) => event.body?.includes('通知岗位暂不可达'))).toBe(false)
  expect(f.feedback.hasPendingFeedback()).toBe(false)
})

it('still reports an unreachable post when the holder is in no active Room', () => {
  const f = fixture()
  f.repository.putMember({ ...member('dev-room', 'lead'), status: 'left' })
  f.directory.roles = f.directory.roles.map((role) =>
    role.id === 'dev-lead' ? { ...role, organizationUnitId: 'eff' } : role
  )
  f.kernel.tickets.create(f.ticket)
  f.feedback.start()
  f.advance()
  f.feedback.reconcile()
  const notice = f.notices().find((event) => event.body?.includes('通知岗位暂不可达：dev-lead'))
  expect(notice?.subjectAgentId).toBeUndefined()
})

it('does not report a missing supervisor for a ticket of the top group, whose superior is the user', () => {
  const f = fixture()
  f.directory.organizationUnits = (f.directory.organizationUnits ?? []).map((unit) =>
    unit.id === 'root' ? { ...unit, leadRoleId: 'chief' } : unit
  )
  f.directory.roles.push({
    id: 'chief',
    name: '总管',
    responsibilities: '',
    organizationUnitId: 'root'
  })
  const ticket = StudioTicketSchema.parse({
    ...f.ticket,
    ticketId: 'root-routine',
    assignee: undefined,
    unitId: 'root',
    department: '组织',
    status: 'open',
    waitingReason: null,
    dispatch: { roomId: 'dev-room', eventId: 'root-dispatch', leadAgentId: 'lead' },
    feedbackRoutes: [
      {
        id: 'created',
        event: 'ticket_created',
        targetRoleIds: ['dev-eng'],
        includeSupervisor: true
      }
    ]
  })
  f.kernel.tickets.create(ticket)
  f.feedback.start()
  const bodies = f.notices().map((event) => event.body ?? '')
  expect(bodies.length).toBeGreaterThan(0)
  expect(bodies.some((body) => body.includes('supervisor'))).toBe(false)
})

it('keeps successful routine feedback quiet while a failed routine still notifies its reporting lead', () => {
  const f = fixture()
  const routine = StudioTicketSchema.parse({
    ...f.ticket,
    ticketId: 'routine-quiet',
    kind: 'routine',
    source: { kind: 'routine', unitId: 'dev', routineId: 'daily' },
    routine: {
      unitId: 'dev',
      routineId: 'daily',
      review: 'auto',
      scheduledFor: Date.parse(f.ticket.createdAt)
    },
    status: 'open',
    waitingReason: null
  })
  f.kernel.tickets.create(routine)
  f.feedback.start()
  expect(f.notices()).toEqual([])
  f.kernel.tickets.update(routine.ticketId, (ticket) => ({
    ...ticket,
    status: 'waiting',
    waitingReason: 'post_vacant'
  }))
  f.advance()
  f.feedback.reconcile()
  expect(f.notices()).toHaveLength(1)
  expect(f.notices()[0]?.subjectAgentId).toBe('lead')
})
