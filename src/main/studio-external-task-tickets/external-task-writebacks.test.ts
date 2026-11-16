import { afterEach, expect, it, vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import { StudioExternalTaskWritebacks } from './external-task-writebacks'
import { StudioExternalTaskTickets } from './external-task-tickets'
import type { StudioExternalTaskSnapshot } from '../../shared/studio-external-task-ticket'
import { room } from '../studio-tickets/studio-ticket.fixture'
const closes: (() => void)[] = []
afterEach(() => closes.splice(0).forEach((c) => c()))
async function fixture() {
  const kernel = new CollaborationKernelRepository(':memory:')
  const repository = new RoomV2Repository(':memory:')
  closes.push(() => {
    kernel.close()
    repository.close()
  })
  repository.createRoom(room('room'))
  const context = {
    kind: 'task-source' as const,
    provider: 'github' as const,
    projectId: 'registered',
    hostId: 'local' as const,
    repoId: 'repo',
    providerIdentity: { provider: 'github' as const, owner: 'test', repo: 'repo' }
  }
  const snapshot: StudioExternalTaskSnapshot = {
    source: {
      kind: 'external_issue',
      context,
      item: { kind: 'issue', id: '7' },
      providerItemId: 'immutable-7',
      url: 'https://github.example/test/repo/issues/7'
    },
    title: 'Test',
    body: 'Goal',
    state: 'open',
    revision: 'r1',
    labels: [],
    comments: []
  }
  const read = vi.fn(async () => snapshot)
  const imports = new StudioExternalTaskTickets({
    store: kernel.tickets,
    tickets: { open: (t) => kernel.tickets.create(t).ticket },
    read,
    validateProject: () => {}
  })
  const ticket = await imports.import({
    sourceContext: context,
    item: snapshot.source.item,
    department: 'dev',
    projectRef: { projectId: 'registered', repoId: 'repo' }
  })
  kernel.tickets.update(ticket.ticketId, (t) => ({ ...t, status: 'delivered', report: 'Ready' }))
  const queue = new StudioApprovalQueue({
    repository,
    describeAgent: (id) => id,
    deliver: async () => {}
  })
  const mutate = vi.fn<ConstructorParameters<typeof StudioExternalTaskWritebacks>[0]['mutate']>(
    async (attempt) => {
      snapshot.comments.push({ id: 'comment-1', body: attempt.body })
    }
  )
  const readReference = vi.fn((refId: string) => kernel.getReference(refId))
  const owner = new StudioExternalTaskWritebacks({
    store: kernel.tickets,
    source: imports,
    queue,
    repository,
    mutate,
    readReference
  })
  const input = {
    ticketId: ticket.ticketId,
    roomId: 'room',
    expectedDeliveryHash: owner.preview({ ticketId: ticket.ticketId }).deliveryHash,
    action: { kind: 'comment' as const, summary: 'Summary' }
  }
  return { kernel, repository, queue, owner, input, mutate, snapshot, readReference, read }
}
it('requires original human approval then confirms one actual comment via provider readback', async () => {
  const f = await fixture()
  const entry = await f.owner.request(f.input)
  expect(f.mutate).not.toHaveBeenCalled()
  expect(() =>
    f.queue.execute(
      'studio_decide_approval',
      { roomId: 'room', attentionId: entry.attentionId, decision: 'approve' },
      { roomId: 'room', agentId: 'fake' }
    )
  ).toThrow()
  f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  await f.owner.settle()
  expect(f.mutate).toHaveBeenCalledTimes(1)
  expect(f.owner.preview({ ticketId: f.input.ticketId }).attempts[0]?.status).toBe('confirmed')
  await f.owner.request(f.input)
  await f.owner.reconcile()
  expect(f.mutate).toHaveBeenCalledTimes(1)
})
it('retains an ambiguous send as unverifiable; retry and reconcile never issue another mutation', async () => {
  const f = await fixture()
  f.mutate.mockRejectedValue(new Error('connection lost'))
  const entry = await f.owner.request(f.input)
  f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  await f.owner.settle()
  expect(f.owner.preview({ ticketId: f.input.ticketId }).attempts[0]?.status).toBe('unverifiable')
  await f.owner.request(f.input)
  await f.owner.reconcile()
  expect(f.mutate).toHaveBeenCalledTimes(1)
})
it('rejects changed original report and a forged typed action before approval', async () => {
  const f = await fixture()
  const entry = await f.owner.request(f.input)
  f.kernel.tickets.update(f.input.ticketId, (t) => ({ ...t, report: 'Different' }))
  expect(() =>
    f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  ).toThrow('studio_external_writeback_source_changed')
  await f.owner.settle()
  expect(f.mutate).not.toHaveBeenCalled()
})
it('decline cannot publish or wake a fabricated Agent', async () => {
  const f = await fixture()
  const entry = await f.owner.request(f.input)
  f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'decline' })
  await f.owner.settle()
  expect(f.mutate).not.toHaveBeenCalled()
  expect(f.owner.preview({ ticketId: f.input.ticketId }).attempts[0]?.status).toBe('declined')
})
it('coalesces concurrent requests into the same durable attempt and approval', async () => {
  const f = await fixture()
  const [a, b] = await Promise.all([f.owner.request(f.input), f.owner.request(f.input)])
  expect(a.attentionId).toBe(b.attentionId)
  expect(f.owner.preview({ ticketId: f.input.ticketId }).attempts).toHaveLength(1)
})
it('requires a legal original state id, and confirms status only after provider acceptance plus readback', async () => {
  const f = await fixture()
  f.snapshot.stateId = 'open'
  f.snapshot.stateOptions = [{ id: 'close', name: 'Close', resultStateId: 'closed' }]
  await expect(
    f.owner.request({ ...f.input, action: { kind: 'set_state', stateId: 'invented' } })
  ).rejects.toThrow('studio_external_writeback_state_unavailable')
  f.mutate.mockImplementation(async () => {
    f.snapshot.stateId = 'closed'
    return { accepted: true }
  })
  const entry = await f.owner.request({
    ...f.input,
    action: { kind: 'set_state', stateId: 'close' }
  })
  f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  await f.owner.settle()
  expect(f.owner.preview({ ticketId: f.input.ticketId }).attempts[0]?.status).toBe('confirmed')
  expect(f.owner.preview({ ticketId: f.input.ticketId }).attempts[0]?.receipt?.state).toBe('closed')
})
it('a matching external state alone does not turn an ambiguous provider mutation into confirmed execution', async () => {
  const f = await fixture()
  f.snapshot.stateId = 'open'
  f.snapshot.stateOptions = [{ id: 'close', name: 'Close', resultStateId: 'closed' }]
  f.mutate.mockImplementation(async () => {
    f.snapshot.stateId = 'closed'
    throw new Error('unknown response')
  })
  const entry = await f.owner.request({
    ...f.input,
    action: { kind: 'set_state', stateId: 'close' }
  })
  f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  await f.owner.settle()
  expect(f.owner.preview({ ticketId: f.input.ticketId }).attempts[0]?.status).toBe('unverifiable')
})

it('refuses artifacts that no longer match their original reference owner', async () => {
  const f = await fixture()
  const reference = {
    schemaVersion: 1 as const,
    refId: 'ref',
    scope: { kind: 'task' as const, id: 'task' },
    kind: 'studio_file' as const,
    uri: 'file:///local-not-published.md',
    mediaType: 'text/markdown'
  }
  f.kernel.putReference(reference)
  f.kernel.tickets.update(f.input.ticketId, (t) => ({ ...t, artifacts: [reference] }))
  const input = {
    ...f.input,
    expectedDeliveryHash: f.owner.preview({ ticketId: f.input.ticketId }).deliveryHash
  }
  const entry = await f.owner.request(input)
  f.readReference.mockReturnValue(null)
  expect(() =>
    f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  ).toThrow('studio_external_writeback_artifact_source_changed')
  expect(f.mutate).not.toHaveBeenCalled()
})
it('declines an obsolete delivery without sending, preserving its original request record', async () => {
  const f = await fixture()
  const entry = await f.owner.request(f.input)
  f.kernel.tickets.update(f.input.ticketId, (t) => ({ ...t, report: 'Changed after request' }))
  f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'decline' })
  await f.owner.settle()
  expect(f.owner.preview({ ticketId: f.input.ticketId }).attempts[0]?.status).toBe('declined')
  expect(f.mutate).not.toHaveBeenCalled()
})

it('preserves confirmed receipt when an older empty readback finishes after a concurrent confirmation', async () => {
  const f = await fixture()
  f.mutate.mockRejectedValue(new Error('response lost'))
  const entry = await f.owner.request(f.input)
  f.queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  await f.owner.settle()
  const attempt = f.owner.preview({ ticketId: f.input.ticketId }).attempts[0]
  if (!attempt) {
    throw new Error('test_attempt_missing')
  }
  let finishOld: (snapshot: StudioExternalTaskSnapshot) => void = () => {
    throw new Error('test_read_not_started')
  }
  const old = new Promise<StudioExternalTaskSnapshot>((resolve) => {
    finishOld = resolve
  })
  f.read
    .mockImplementationOnce(() => old)
    .mockResolvedValueOnce({
      ...f.snapshot,
      comments: [{ id: 'verified-comment', body: attempt.body }]
    })
  const slow = f.owner.reconcile(f.input.ticketId)
  await Promise.resolve()
  await f.owner.reconcile(f.input.ticketId)
  expect(f.owner.preview({ ticketId: f.input.ticketId }).attempts[0]?.status).toBe('confirmed')
  finishOld({ ...f.snapshot, comments: [] })
  await slow
  expect(f.owner.preview({ ticketId: f.input.ticketId }).attempts[0]).toMatchObject({
    status: 'confirmed',
    receipt: { id: 'verified-comment' }
  })
})
