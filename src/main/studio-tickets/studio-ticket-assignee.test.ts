import { afterEach, expect, it, vi } from 'vitest'
import { StudioTicketSchema } from '../../shared/studio-ticket'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioTicketService } from './studio-ticket-service'
import { departmentDirectory, member, organizationOf, room } from './studio-ticket.fixture'
import { readPendingTicketActions } from '../studio-ops/studio-pending-ticket-actions'
import { studioTicketEventId } from './studio-ticket-event-identity'

const close: (() => void)[] = []
afterEach(() => {
  for (const cleanup of close.splice(0)) {
    cleanup()
  }
})
function fixture() {
  const kernel = new CollaborationKernelRepository(':memory:')
  const rooms = new RoomV2Repository(':memory:')
  close.push(() => {
    rooms.close()
    kernel.close()
  })
  const directory = departmentDirectory('dev-room')
  rooms.createRoom(room('dev-room'))
  for (const id of ['lead', 'eng', 'other']) {
    rooms.putMember(member('dev-room', id))
  }
  const deliver = vi.fn(async () => {})
  const service = new StudioTicketService({
    store: kernel.tickets,
    rooms,
    organization: () => organizationOf(directory),
    deliver,
    readReference: (refId) => kernel.getReference(refId)
  })
  return { kernel, rooms, directory, deliver, service }
}
function ticket(extra: Record<string, unknown> = {}) {
  return StudioTicketSchema.parse({
    schemaVersion: 1,
    ticketId: 'work',
    kind: 'work',
    parentTicketId: null,
    title: 'Work',
    goal: 'Goal',
    acceptance: 'Accepted',
    priority: 'normal',
    department: '开发部',
    unitId: 'dev',
    projectId: null,
    requester: { kind: 'operator' },
    source: { kind: 'memo', roomId: 'dev-room', eventId: 'memo', item: 0 },
    status: 'waiting',
    waitingReason: null,
    returns: 0,
    dispatch: null,
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...extra
  })
}

it('preserves original department-lead routing when an old ticket has no assignee', () => {
  const f = fixture()
  expect(f.service.open(ticket()).dispatch?.leadAgentId).toBe('lead')
})

it('dispatches an explicit post to its current holder and keeps the admitted owner after the post changes', () => {
  const f = fixture()
  const opened = f.service.open(ticket({ assignee: { kind: 'role', roleId: 'dev-eng' } }))
  expect(opened.dispatch?.leadAgentId).toBe('eng')
  f.directory.profiles = f.directory.profiles.map((profile) => ({
    ...profile,
    assignments:
      profile.agentId === 'other'
        ? [{ projectId: null, roleIds: ['dev-eng'], responsibilities: '' }]
        : profile.assignments.map((assignment) => ({
            ...assignment,
            roleIds: assignment.roleIds.filter((id) => id !== 'dev-eng')
          }))
  }))
  f.service.dispatchWaiting()
  expect(f.kernel.tickets.get(opened.ticketId)?.dispatch).toEqual(opened.dispatch)
  expect(f.deliver).toHaveBeenCalledOnce()
})

it('keeps an unfilled post waiting and dispatches it only when the original directory seats a holder', () => {
  const f = fixture()
  f.directory.profiles = f.directory.profiles.filter((profile) => profile.agentId !== 'eng')
  const waiting = f.service.open(ticket({ assignee: { kind: 'role', roleId: 'dev-eng' } }))
  expect(waiting).toMatchObject({ status: 'waiting', waitingReason: 'post_vacant', dispatch: null })
  expect(readPendingTicketActions([waiting], (id) => id)[0]?.target).toMatchObject({
    kind: 'ticket',
    ticketId: waiting.ticketId
  })
  expect(f.deliver).not.toHaveBeenCalled()
  f.directory.profiles.push({
    agentId: 'eng',
    revision: 1,
    assignments: [{ projectId: null, roleIds: ['dev-eng'], responsibilities: '' }]
  })
  f.service.dispatchWaiting()
  expect(f.kernel.tickets.get(waiting.ticketId)?.dispatch?.leadAgentId).toBe('eng')
})

it('does not resolve a post from another department or from the wrong project assignment', () => {
  const f = fixture()
  f.directory.roles.push({
    id: 'foreign',
    name: 'Foreign',
    responsibilities: '',
    organizationUnitId: 'elsewhere',
    primaryAgentId: 'eng'
  })
  expect(
    f.service.open(ticket({ assignee: { kind: 'role', roleId: 'foreign' } })).waitingReason
  ).toBe('post_vacant')
  f.directory.organizationUnits = f.directory.organizationUnits?.map((unit) =>
    unit.id === 'dev' ? { ...unit, projectId: 'web' } : unit
  )
  f.directory.profiles = f.directory.profiles.map((profile) =>
    profile.agentId === 'eng'
      ? {
          ...profile,
          assignments: [{ projectId: 'elsewhere', roleIds: ['dev-eng'], responsibilities: '' }]
        }
      : profile
  )
  expect(
    f.service.open(
      ticket({
        ticketId: 'project-work',
        projectId: 'web',
        assignee: { kind: 'role', roleId: 'dev-eng' }
      })
    ).waitingReason
  ).toBe('post_vacant')
})

it('attaches original registered result and artifact references without copying their contents', () => {
  const f = fixture()
  const result = {
    schemaVersion: 1,
    refId: 'actual-result',
    kind: 'room_message',
    scope: { kind: 'room', id: 'dev-room' },
    roomId: 'dev-room',
    messageId: 'original-message'
  }
  const artifact = {
    schemaVersion: 1,
    refId: 'actual-artifact',
    kind: 'studio_file',
    scope: { kind: 'room', id: 'dev-room' },
    uri: 'studio://artifact/original',
    mediaType: 'text/plain'
  }
  f.kernel.putReference(result)
  f.kernel.putReference(artifact)
  const opened = f.service.open(ticket({ execution: { mode: 'direct' } }))
  const delivered = f.service.deliver(
    { kind: 'agent', roomId: 'dev-room', agentId: 'lead' },
    {
      ticketId: opened.ticketId,
      report: 'Original references attached',
      artifacts: [result, artifact]
    }
  )
  expect(delivered.artifacts).toEqual([result, artifact])
  expect(f.kernel.getReference(artifact.refId)).toEqual(artifact)
})

it('refuses an unknown or rewritten artifact reference before changing delivery state', () => {
  const f = fixture()
  const artifact = {
    schemaVersion: 1,
    refId: 'actual-artifact',
    kind: 'studio_file',
    scope: { kind: 'room', id: 'dev-room' },
    uri: 'studio://artifact/original',
    mediaType: 'text/plain'
  }
  f.kernel.putReference(artifact)
  const opened = f.service.open(ticket())
  for (const invalid of [
    { ...artifact, uri: 'studio://artifact/forged' },
    { ...artifact, refId: 'unregistered' }
  ]) {
    expect(() =>
      f.service.deliver(
        { kind: 'agent', roomId: 'dev-room', agentId: 'lead' },
        { ticketId: opened.ticketId, report: 'Claimed result', artifacts: [invalid] }
      )
    ).toThrow('studio_ticket_artifact_source_unverifiable')
    expect(f.kernel.tickets.get(opened.ticketId)?.status).toBe('open')
  }
})

it('resolves projectRef against registered Project and Repo owners without turning it into organization scope', () => {
  const f = fixture()
  f.service.projectSource = {
    getProjects: () => [{ id: 'registered-project', sourceRepoIds: ['registered-repo'] }],
    getRepos: () => [{ id: 'registered-repo' }]
  }
  const opened = f.service.open(
    ticket({
      projectRef: { projectId: 'registered-project', repoId: 'registered-repo', baseRef: 'main' }
    })
  )
  expect(opened.projectId).toBeNull()
  expect(opened.projectRef?.projectId).toBe('registered-project')
  expect(opened).toMatchObject({ status: 'waiting', waitingReason: 'workspace_unavailable' })
})

it('rejects unverified source project/repo identity before creating a ticket', () => {
  const f = fixture()
  f.service.projectSource = {
    getProjects: () => [{ id: 'registered-project', sourceRepoIds: ['actual-repo'] }],
    getRepos: () => [{ id: 'foreign-repo' }]
  }
  expect(() =>
    f.service.open(
      ticket({ projectRef: { projectId: 'registered-project', repoId: 'foreign-repo' } })
    )
  ).toThrow('studio_ticket_project_repo_mismatch')
  expect(f.kernel.tickets.list()).toEqual([])
})

it('records a revised direct delivery under its actual rework round instead of colliding with the first report', () => {
  const f = fixture()
  const opened = f.service.open(
    ticket({ requester: { kind: 'agent', roomId: 'dev-room', agentId: 'other' } })
  )
  const caller = { kind: 'agent', roomId: 'dev-room', agentId: 'lead' } as const
  f.service.deliver(caller, { ticketId: opened.ticketId, report: 'First report' })
  f.service.review(
    { kind: 'operator' },
    { ticketId: opened.ticketId, verdict: 'return', note: 'Revise' }
  )
  const revised = f.service.deliver(caller, { ticketId: opened.ticketId, report: 'Revised report' })
  expect(revised).toMatchObject({ status: 'delivered', returns: 1, report: 'Revised report' })
  expect(
    f.rooms.getEventById('dev-room', studioTicketEventId(opened.ticketId, 'delivered-1'))?.body
  ).toContain('Revised report')
})
