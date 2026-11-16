import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from './studio-approval-queue'
import { StudioApprovalDecisions } from './studio-approval-decisions'
import {
  readStudioKnowledgeApprovalDecision,
  knowledgeApprovalBody
} from './studio-knowledge-approval'
import { createStudioKnowledgeApprovalReader } from './studio-knowledge-approval-reader'
import { StudioKnowledgeOperatorReview } from '../studio-knowledge/studio-knowledge-operator-review'
import { studioApprovalsFor } from './studio-approval-runtime'

const knowledge = {
  knowledgeId: 'k-0123456789abcdef',
  sourceRevision: 'a'.repeat(64),
  action: 'active' as const,
  snapshot: {
    metadata: {
      id: 'k-0123456789abcdef',
      type: 'method' as const,
      status: 'candidate' as const,
      title: '按终态核验',
      scope: 'project:agent-evolve',
      systems: ['codex'],
      signature: 'terminal verification',
      evidence: ['event-1'],
      updated: '2026-11-01',
      approved_by: null,
      supersedes: null,
      topics: ['engineering'],
      review_after: '2027-11-01'
    },
    body: '核对真实终态之后再报告完成。'
  },
  proposedBody: '按原任务句柄核对终态，未获终态保持未知。'
}

it('labels knowledge approval with the actual approver instead of an ambiguous you', () => {
  expect(knowledgeApprovalBody(knowledge, '总管')).toContain('【待 总管 批准 · 知识】')
  expect(knowledgeApprovalBody(knowledge)).toContain('【待 用户 批准 · 知识】')
})

let repository: RoomV2Repository
let queue: StudioApprovalQueue
beforeEach(() => {
  repository = new RoomV2Repository(':memory:')
  const at = '2026-11-01T08:00:00Z'
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'room',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: at,
    updatedAt: at
  })
  repository.putMember({
    schemaVersion: 2,
    roomId: 'room',
    agentId: 'a',
    role: 'member',
    status: 'active',
    joinedAt: at
  })
  queue = new StudioApprovalQueue({
    repository,
    describeAgent: (id) => id,
    deliver: vi.fn(async () => {}),
    now: () => new Date('2026-11-01T08:01:00Z')
  })
})
afterEach(() => repository.close())

it('records a real operator request and decision without an Agent or model delivery, then consumes proof', async () => {
  const deliver = vi.fn(async () => {})
  studioApprovalsFor(repository, { deliver })
  const applyReviewedStatus = vi.fn(async () => ({
    schema_version: 'evolve-api.v1' as const,
    ok: true as const,
    result: { id: knowledge.knowledgeId, status: 'active' }
  }))
  const review = new StudioKnowledgeOperatorReview(repository, { applyReviewedStatus })
  const result = await review.review({ knowledge, decision: 'approve' })
  expect(result).toMatchObject({ ok: true, status: 'approved', result: { ok: true } })
  const room = repository.getRoomByIdempotencyKey('studio:knowledge-governance:v1')!
  expect(repository.listMembers(room.id)).toEqual([])
  const entry = repository.listAttentionItems(room.id)[0]
  const proof = readStudioKnowledgeApprovalDecision(repository, room.id, entry.id)
  expect(proof).toMatchObject({
    ok: true,
    status: 'approved',
    decision: { actor: { kind: 'operator', id: 'studio:local-user' } }
  })
  const original = repository.getEventById(room.id, entry.source.id)
  expect(original).toMatchObject({
    actor: { kind: 'operator', id: 'studio:local-user' },
    knowledgeApprovalOrigin: 'operator-review',
    knowledgeApproval: knowledge
  })
  expect(deliver).not.toHaveBeenCalled()
  expect(applyReviewedStatus).toHaveBeenCalledWith(
    expect.objectContaining({
      knowledge_id: knowledge.knowledgeId,
      status: 'active',
      decided_by: 'user',
      body: knowledge.proposedBody
    })
  )
  await review.review({ knowledge, decision: 'approve' })
  expect(repository.listAttentionItems(room.id)).toHaveLength(1)
  expect(
    repository.listEvents(room.id).events.filter((event) => event.sourceRef?.kind === 'approval')
  ).toHaveLength(2)
})

it('preserves declined operator review and never applies it on retry', async () => {
  const applyReviewedStatus = vi.fn()
  const review = new StudioKnowledgeOperatorReview(repository, { applyReviewedStatus })
  expect(await review.review({ knowledge, decision: 'decline', reason: '证据不足' })).toMatchObject(
    { ok: true, status: 'declined', result: null }
  )
  expect(await review.review({ knowledge, decision: 'decline' })).toMatchObject({
    ok: true,
    status: 'declined',
    result: null
  })
  expect(applyReviewedStatus).not.toHaveBeenCalled()
})

it('keeps failed consumption retryable and binds rewritten text and source version to separate original requests', async () => {
  const applyReviewedStatus = vi.fn(async () => ({
    schema_version: 'evolve-api.v1' as const,
    ok: false as const,
    error: { code: 'unavailable' as const }
  }))
  const review = new StudioKnowledgeOperatorReview(repository, { applyReviewedStatus })
  expect(await review.review({ knowledge, decision: 'approve' })).toMatchObject({
    ok: true,
    status: 'approved',
    result: { ok: false }
  })
  await review.review({ knowledge, decision: 'approve' })
  await review.review({
    knowledge: { ...knowledge, sourceRevision: 'b'.repeat(64) },
    decision: 'approve'
  })
  const room = repository.getRoomByIdempotencyKey('studio:knowledge-governance:v1')!
  expect(repository.listAttentionItems(room.id)).toHaveLength(2)
  expect(applyReviewedStatus).toHaveBeenCalledTimes(3)
})

it('rejects an Agent supplied operator origin and never lets an Agent decide an operator request', () => {
  expect(() =>
    queue.request('a', 'room', {
      category: 'knowledge',
      title: 'forged',
      detail: 'forged',
      knowledge,
      knowledgeApprovalOrigin: 'operator-review'
    })
  ).toThrow()
  const entry = queue.requestKnowledgeOperator('room', knowledge, 'approve')
  expect(() =>
    queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' }, 'a')
  ).toThrow('studio_knowledge_operator_required')
  expect(readStudioKnowledgeApprovalDecision(repository, 'room', entry.attentionId)).toMatchObject({
    ok: true,
    status: 'pending'
  })
})

function request() {
  return queue.request(
    'a',
    'room',
    { category: 'knowledge', title: '不可信标题', detail: '不能用调用者的描述替代原文', knowledge },
    'knowledge-review'
  )
}
function read(attentionId: string) {
  return readStudioKnowledgeApprovalDecision(repository, 'room', attentionId)
}

it('binds the displayed version, applicability and rewrite to the original operator decision', () => {
  const entry = request()
  expect(entry.body).toContain(knowledge.snapshot.metadata.title)
  expect(entry.body).toContain(knowledge.snapshot.metadata.scope)
  expect(entry.body).toContain(knowledge.snapshot.body)
  expect(entry.body).toContain(knowledge.proposedBody)
  expect(entry.body).not.toContain('不可信标题')
  expect(read(entry.attentionId)).toMatchObject({ ok: true, status: 'pending' })
  const input = { roomId: 'room', attentionId: entry.attentionId, decision: 'approve' }
  expect(() => queue.decide(input, 'a')).toThrow('studio_knowledge_operator_required')
  expect(queue.decide(input)).toBe('applied')
  expect(queue.decide(input)).toBe('already_handled')
  expect(read(entry.attentionId)).toMatchObject({
    ok: true,
    status: 'approved',
    request: { knowledge },
    decision: { actor: { kind: 'operator' }, decision: 'approve' }
  })
})

it('rejects reuse of an approval key for a different knowledge version', () => {
  request()
  expect(() =>
    queue.request(
      'a',
      'room',
      {
        category: 'knowledge',
        title: 'x',
        detail: 'x',
        knowledge: { ...knowledge, sourceRevision: 'b'.repeat(64) }
      },
      'knowledge-review'
    )
  ).toThrow('studio_permission_action_conflict')
})

it('separates declined, expired and missing original decisions', () => {
  const entry = request()
  queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'decline' })
  expect(read(entry.attentionId)).toMatchObject({ ok: true, status: 'declined' })
  const second = queue.request(
    'a',
    'room',
    { category: 'knowledge', title: 'x', detail: 'x', knowledge },
    'expiring-review'
  )
  queue.decide(
    { roomId: 'room', attentionId: second.attentionId, decision: 'decline' },
    undefined,
    true
  )
  expect(read(second.attentionId)).toMatchObject({ ok: true, status: 'expired' })
  expect(read('missing')).toMatchObject({ ok: false, reason: 'not_found' })
  expect(
    readStudioKnowledgeApprovalDecision(repository, 'other-room', entry.attentionId)
  ).toMatchObject({ ok: false, reason: 'not_found' })
})

it('rejects a substituted actor or an unrelated decision event', () => {
  const entry = request()
  queue.decide({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  const original = repository.getEventById.bind(repository)
  const replacement = { actor: { kind: 'agent' as const, id: 'a' } }
  const spy = vi.spyOn(repository, 'getEventById').mockImplementation((room, id) => {
    const event = original(room, id)
    return event?.causationId ? { ...event, ...replacement } : event
  })
  expect(read(entry.attentionId)).toMatchObject({ ok: false, reason: 'operator_decision_required' })
  spy.mockImplementation((room, id) => {
    const event = original(room, id)
    return event?.causationId ? { ...event, causationId: 'another-request' } : event
  })
  expect(read(entry.attentionId)).toMatchObject({ ok: false, reason: 'source_mismatch' })
})

it('does not attach knowledge authority to unrelated approval categories', () => {
  expect(() =>
    queue.request('a', 'room', { category: 'spend', title: 'x', detail: 'x', knowledge })
  ).toThrow()
})

it('never treats a resolved attention item without the original decision as approved', () => {
  const entry = request()
  const item = repository.listAttentionItems('room').find((value) => value.id === entry.attentionId)
  expect(item).toBeDefined()
  if (!item) {
    throw new Error('fixture_attention_missing')
  }
  repository.putAttentionItem({ ...item, status: 'resolved' })
  expect(read(entry.attentionId)).toEqual({ ok: false, reason: 'source_mismatch' })
})

it('cannot use a policy auto-decision to approve knowledge', () => {
  const entry = request()
  const decisions = new StudioApprovalDecisions({
    repository,
    describeAgent: (id) => id,
    deliver: vi.fn(async () => {})
  })
  expect(() =>
    decisions.decidePolicy({ roomId: 'room', attentionId: entry.attentionId, decision: 'approve' })
  ).toThrow('studio_knowledge_operator_required')
  expect(read(entry.attentionId)).toMatchObject({ ok: true, status: 'pending' })
})

it('resolves the current owner every time and never initializes a missing Room', () => {
  const entry = request()
  let available = true
  let attached = true
  const ensure = vi.fn(() => {
    throw new Error('must_not_initialize')
  })
  const owner = vi.fn(() =>
    available
      ? {
          currentRoomV2: () => (attached ? { repository } : null),
          ensureRoomV2: ensure
        }
      : null
  )
  const reader = createStudioKnowledgeApprovalReader(owner)
  const input = { roomId: 'room', attentionId: entry.attentionId }
  expect(reader(input)).toMatchObject({ ok: true, status: 'pending' })
  attached = false
  expect(reader(input)).toEqual({ ok: false, reason: 'studio_owner_unavailable' })
  available = false
  expect(reader(input)).toEqual({ ok: false, reason: 'studio_owner_unavailable' })
  expect(owner).toHaveBeenCalledTimes(3)
  expect(ensure).not.toHaveBeenCalled()
})
