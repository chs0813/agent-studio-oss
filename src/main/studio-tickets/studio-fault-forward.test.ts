import { directMessagesFixture } from '../studio-messaging/studio-direct-messages.fixture'
import { afterEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { StudioTicketService } from './studio-ticket-service'
import { forwardRoomFaultsToOperations } from './studio-fault-forward'
import { undeliveredAttentionId } from '../room-v2/room-v2-native-delivery-records'
import { departmentDirectory, member, organizationOf, room } from './studio-ticket.fixture'

const close: (() => void)[] = []
afterEach(() => {
  for (const cleanup of close.splice(0)) {
    cleanup()
  }
})
function fixture(withOperations = true) {
  const rooms = new RoomV2Repository(':memory:')
  const kernel = new CollaborationKernelRepository(':memory:')
  const directory = departmentDirectory('ops-room')
  directory.organizationUnits = directory.organizationUnits?.map((unit) =>
    unit.id === 'dev' && withOperations ? { ...unit, function: 'operations' } : unit
  )
  for (const id of ['ops-room', 'work-room', 'other-room']) {
    rooms.createRoom(room(id))
  }
  rooms.putMember(member('ops-room', 'lead'))
  const deliver = vi.fn(async (_event: unknown, _agentId: string) => {})
  const organization = () => organizationOf(directory)
  let now = Date.parse('2026-11-07T00:00:00Z')
  const tickets = new StudioTicketService({
    store: kernel.tickets,
    rooms,
    organization,
    deliver,
    now: () => new Date(now)
  })
  let stop = () => {}
  const start = () => {
    stop()
    stop = forwardRoomFaultsToOperations({
      repository: rooms,
      directMessages: kernel.directMessages,
      organization,
      tickets,
      store: kernel.tickets,
      now: () => new Date(now)
    })
  }
  start()
  close.push(() => {
    stop()
    tickets.close()
    rooms.close()
    kernel.close()
  })
  const fault = (
    id: string,
    roomId = 'work-room',
    reason = 'room_target_busy_timeout',
    previousAttemptId?: string,
    eventId = id
  ) => {
    const at = new Date(now).toISOString()
    if (!rooms.getEventById(roomId, eventId)) {
      rooms.appendEvent({
        schemaVersion: 2,
        id: eventId,
        idempotencyKey: eventId,
        roomId,
        type: 'message',
        actor: { kind: 'operator', id: 'user' },
        correlationId: eventId,
        body: 'work',
        createdAt: at
      })
    }
    rooms.putDelivery({
      schemaVersion: 2,
      id,
      eventId,
      roomId,
      agentId: 'eng',
      attemptId: id,
      wakeId: id,
      status: 'failed',
      executionState: 'not_started',
      reason,
      previousAttemptId,
      updatedAt: at
    })
    const attention = {
      schemaVersion: 2 as const,
      id: undeliveredAttentionId(id),
      roomId,
      source: { kind: 'event' as const, id: eventId },
      category: 'delivery_failed' as const,
      status: 'open' as const,
      createdAt: at,
      updatedAt: at
    }
    rooms.putAttentionItem(attention)
    return attention
  }
  const success = async (id: string, roomId = 'work-room', agentId = 'eng') => {
    const at = new Date(now).toISOString()
    rooms.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId,
      type: 'message',
      actor: { kind: 'operator', id: 'user' },
      correlationId: id,
      body: 'success',
      createdAt: at
    })
    rooms.putDelivery({
      schemaVersion: 2,
      id,
      eventId: id,
      roomId,
      agentId,
      attemptId: id,
      status: 'completed',
      updatedAt: at
    })
    await new Promise(setImmediate)
  }
  return {
    rooms,
    kernel,
    tickets,
    deliver,
    fault,
    success,
    start,
    pause: () => stop(),
    advance: (ms: number) => {
      now += ms
    }
  }
}

it('opens one ordinary operations ticket and accumulates Agent + reason incidents through the existing store', () => {
  const f = fixture()
  f.fault('first')
  f.fault('second', 'other-room')
  f.fault('second', 'other-room')
  f.start()
  expect(f.tickets.list()).toHaveLength(1)
  expect(f.tickets.list()[0]).toMatchObject({
    kind: 'work',
    status: 'open',
    fault: {
      agentId: 'eng',
      reason: 'room_target_busy_timeout',
      count: 2
    }
  })
  expect(f.deliver).toHaveBeenCalledTimes(1)
  expect(f.deliver.mock.calls[0]?.[1]).toBe('lead')
})

it('opens a new ticket only for a new incident after the previous ticket was closed', () => {
  const f = fixture()
  f.fault('first')
  f.kernel.tickets.update(f.tickets.list()[0]!.ticketId, (current) => ({
    ...current,
    status: 'accepted'
  }))
  f.start()
  expect(f.tickets.list()).toHaveLength(1)
  f.fault('second')
  expect(f.tickets.list()).toHaveLength(2)
  expect(f.tickets.list().filter((t) => t.status !== 'accepted')).toHaveLength(1)
})

it('busy timeout opens a fault ticket; a later same-Room success closes the alert with delivery ID and time', async () => {
  const f = fixture()
  const attention = f.fault('first')
  f.advance(1000)
  await f.success('recovered')
  expect(f.rooms.listAttentionItems('work-room', 'open')).toHaveLength(0)
  const evidence = f.rooms.listEvents('work-room').events.find((e) => e.type === 'system')
  expect(evidence?.body).toContain('recovered')
  expect(evidence?.body).toContain('2026-11-07T00:00:01.000Z')
  expect(evidence?.body).toContain(attention.id)
  expect(f.tickets.list()[0]?.status).toBe('open')
})

it('does not close for another Room, another Agent, or an older successful delivery', async () => {
  const f = fixture()
  await f.success('older')
  f.advance(1000)
  f.fault('first')
  f.advance(1000)
  await f.success('elsewhere', 'other-room')
  await f.success('other-agent', 'work-room', 'other')
  f.start()
  expect(f.rooms.listAttentionItems('work-room', 'open')).toHaveLength(1)
})

it('reconciles a historical success after restart without opening a stale fault ticket', async () => {
  const f = fixture(false)
  f.fault('first')
  f.pause()
  f.advance(1000)
  await f.success('recovered')
  f.start()
  expect(f.rooms.listAttentionItems('work-room', 'open')).toHaveLength(0)
  expect(f.tickets.list()).toHaveLength(0)
})

it('does not open tickets for temporary retries, quota holds, or operator cancellation', () => {
  const f = fixture()
  for (const reason of ['room_native_open_failed', 'quota_exhausted', 'room_operator_abandoned']) {
    f.fault(reason, 'work-room', reason)
  }
  expect(f.tickets.list()).toHaveLength(0)
})

it('forwards exhausted transient failures only once', () => {
  const f = fixture()
  // A separate intact four-attempt chain proves exhaustion without inventing execution evidence.
  for (const [i, id] of ['b', 'c', 'd', 'e'].entries()) {
    f.fault(
      id,
      'other-room',
      'room_native_open_failed',
      i ? ['b', 'c', 'd'][i - 1] : undefined,
      'retry-event'
    )
  }
  expect(
    f.tickets.list().filter((t) => t.fault?.reason === 'room_native_open_failed')
  ).toHaveLength(1)
})

it('does nothing without operations but handles a failure in the operations Room without looping', () => {
  const none = fixture(false)
  none.fault('first')
  expect(none.tickets.list()).toHaveLength(0)
  const own = fixture()
  own.fault('first', 'ops-room')
  own.fault('first', 'ops-room')
  expect(own.tickets.list()).toHaveLength(1)
  expect(own.deliver).toHaveBeenCalledTimes(1)
})

it('keeps a permanent incident on a waiting ticket when operations cannot receive it yet', () => {
  const f = fixture()
  const lead = f.rooms.listMembers('ops-room')[0]!
  f.rooms.putMember({ ...lead, status: 'left', leftAt: '2026-11-07T00:00:00.000Z' })
  f.fault('first')
  expect(f.tickets.list()).toHaveLength(1)
  expect(f.tickets.list()[0]?.status).toBe('waiting')
  expect(f.deliver).not.toHaveBeenCalled()
  f.rooms.putMember({ ...lead, status: 'active' })
  f.tickets.dispatchWaiting()
  expect(f.tickets.list()[0]?.status).toBe('open')
  expect(f.deliver).toHaveBeenCalledTimes(1)
})

it('deduplicates permanent private incidents on the same operations ticket and counts the original references', async () => {
  const f = fixture()
  const d = directMessagesFixture()
  close.push(d.close)
  const sent = await d.service.send(d.caller, 'lead', '原私信')
  const original = d.repository.directMessages.get(sent.dmId)!
  const failed = { ...original, status: 'failed' as const, errorCode: 'native_session_missing' }
  f.kernel.directMessages.put(failed)
  f.kernel.directMessages.put(failed)
  expect(f.tickets.list()).toHaveLength(1)
  expect(f.tickets.list()[0]?.fault).toMatchObject({ count: 1, occurrences: [{ dmId: sent.dmId }] })
  f.kernel.directMessages.put({ ...failed, dmId: 'second-dm' })
  expect(f.tickets.list()[0]?.fault?.count).toBe(2)
  const ticket = f.tickets.list()[0]!
  f.kernel.tickets.update(ticket.ticketId, (row) => ({ ...row, status: 'accepted' }))
  f.kernel.directMessages.put({ ...failed, dmId: 'third-dm' })
  expect(f.tickets.list()).toHaveLength(2)
  expect(f.tickets.list().find((row) => row.status !== 'accepted')?.fault?.count).toBe(1)
})
it('makes the failed employee manager the sole fault requester instead of the operations supervisor', () => {
  const f = fixture()
  f.fault('reporting-line-fault')
  expect(f.kernel.tickets.list()[0]?.requester).toMatchObject({
    kind: 'agent',
    agentId: 'lead',
    roomId: 'ops-room'
  })
})

it('collects a startup backlog of different members and reasons on one ticket with one wake', async () => {
  const f = fixture()
  f.pause()
  f.fault('room-a', 'work-room', 'room_target_busy_timeout')
  f.fault('room-b', 'other-room', 'room_target_busy_timeout')
  const d = directMessagesFixture()
  close.push(d.close)
  const sent = await d.service.send(d.caller, 'lead', '原私信')
  const original = d.repository.directMessages.get(sent.dmId)!
  f.kernel.directMessages.put({
    ...original,
    status: 'failed',
    errorCode: 'native_session_missing'
  })
  f.start()
  const open = f.tickets.list()
  expect(open).toHaveLength(1)
  expect(open[0]?.fault?.count).toBe(3)
  expect(open[0]?.fault?.occurrences.map((entry) => entry.reason).sort()).toEqual([
    'native_session_missing',
    'room_target_busy_timeout',
    'room_target_busy_timeout'
  ])
  expect(f.deliver).toHaveBeenCalledTimes(1)
})
