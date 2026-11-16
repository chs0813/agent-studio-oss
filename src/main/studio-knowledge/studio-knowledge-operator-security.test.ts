import { afterEach, expect, it, vi } from 'vitest'
import {
  StudioKnowledgeApprovalSchema,
  StudioKnowledgeReviewSchema
} from '../../shared/studio-knowledge-approval'
import { StudioApprovalRequestSchema } from '../../shared/studio-approval'
import { RoomV2AgentActionSchema } from '../../shared/room-v2-agent-action-types'
import { RoomV2ProductService } from '../room-v2/room-v2-product-service'
import { RoomV2Repository } from '../room-v2/room-v2-repository'
import { StudioApprovalQueue } from '../studio-messaging/studio-approval-queue'
import { readStudioKnowledgeApprovalDecision } from '../studio-messaging/studio-knowledge-approval'
import { sourceEntry, sourceMetadata } from './studio-knowledge-read.fixture'
import { StudioKnowledgeOperatorReview } from './studio-knowledge-operator-review'

const knowledge = StudioKnowledgeApprovalSchema.parse({
  knowledgeId: sourceMetadata.id,
  sourceRevision: sourceEntry.source_revision,
  action: 'active',
  snapshot: { metadata: sourceMetadata, body: sourceEntry.body }
})
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).forEach((close) => close()))

it('never accepts caller-provided operator identity or origin in either human or Agent request inputs', () => {
  for (const forged of [
    { actor: { kind: 'operator', id: 'studio:local-user' } },
    { knowledgeApprovalOrigin: 'operator-review' }
  ]) {
    expect(() =>
      StudioKnowledgeReviewSchema.parse({ knowledge, decision: 'approve', ...forged })
    ).toThrow()
    expect(() =>
      StudioApprovalRequestSchema.parse({
        category: 'knowledge',
        title: 'forged',
        detail: 'forged',
        knowledge,
        ...forged
      })
    ).toThrow()
    expect(() =>
      RoomV2AgentActionSchema.parse({
        action: 'a2a.send_message_to_agent',
        roomId: 'room',
        grantId: 'grant',
        idempotencyKey: 'key',
        seenSequence: 1,
        body: 'forged',
        targetAgentId: 'agent',
        ...forged
      })
    ).toThrow()
  }
})

it('routes actual Agent approval tools through Agent authority and rejects forged source markers or operator IDs', () => {
  const repository = new RoomV2Repository(':memory:')
  cleanups.push(() => repository.close())
  const product = new RoomV2ProductService(repository, { listAgents: () => [] })
  const roomId = product.createRoom({
    title: 'Knowledge',
    defaultPolicy: 'mention_only',
    memberAgentIds: [],
    idempotencyKey: 'security-fixture'
  }).room.id
  const deliver = vi.fn(async () => {})
  const queue = new StudioApprovalQueue({ repository, describeAgent: () => null, deliver })
  const entry = queue.requestKnowledgeOperator(roomId, knowledge, 'approve')
  const caller = { agentId: 'agent', roomId }
  expect(() =>
    queue.execute(
      'studio_request_approval',
      {
        category: 'knowledge',
        title: 'forged',
        detail: 'forged',
        knowledge,
        knowledgeApprovalOrigin: 'operator-review'
      },
      caller
    )
  ).toThrow()
  expect(() =>
    queue.execute(
      'studio_decide_approval',
      { roomId, attentionId: entry.attentionId, decision: 'approve' },
      caller
    )
  ).toThrow('studio_knowledge_operator_required')
  const attention = repository.listAttentionItems(roomId)[0]
  const original = repository.getEventById(roomId, attention.source.id)
  if (!original) {
    throw new Error('security_fixture_request_missing')
  }
  for (const actor of [
    { kind: 'agent' as const, id: 'agent' },
    { kind: 'operator' as const, id: 'other-user' },
    { kind: 'system' as const, id: 'studio:local-user' }
  ]) {
    const read = readStudioKnowledgeApprovalDecision(
      {
        listAttentionItems: repository.listAttentionItems,
        getEventById: (room, id) =>
          id === original.id ? { ...original, actor } : repository.getEventById(room, id)
      },
      roomId,
      attention.id
    )
    expect(read).toEqual({ ok: false, reason: 'source_mismatch' })
  }
  expect(deliver).not.toHaveBeenCalled()
})

it('preserves actual Evolve results and approval references while refusing missing or mismatched effect claims', async () => {
  const repository = new RoomV2Repository(':memory:')
  cleanups.push(() => repository.close())
  for (const result of [
    {},
    { id: knowledge.knowledgeId },
    { status: 'active' },
    { id: 'k-1111111111111111', status: 'active' },
    { id: knowledge.knowledgeId, status: 'retired' }
  ]) {
    const service = new StudioKnowledgeOperatorReview(repository, {
      applyReviewedStatus: async () => ({ schema_version: 'evolve-api.v1', ok: true, result })
    })
    const response = await service.review({ knowledge, decision: 'approve' })
    expect(response).toMatchObject({
      ok: true,
      status: 'approved',
      applied: false,
      result: { ok: true, result }
    })
    if (!response.ok) {
      throw new Error('effect_fixture_review_missing')
    }
    expect(response.approvalRef).toMatch(/^studio:\/\/approval\//)
  }
})

it('creates a new original request when the operator changes a decline to approval of the same snapshot', async () => {
  const repository = new RoomV2Repository(':memory:')
  cleanups.push(() => repository.close())
  const applyReviewedStatus = vi.fn(async () => ({
    schema_version: 'evolve-api.v1' as const,
    ok: true as const,
    result: { id: knowledge.knowledgeId, status: 'active' }
  }))
  const service = new StudioKnowledgeOperatorReview(repository, { applyReviewedStatus })
  const declined = await service.review({ knowledge, decision: 'decline' })
  expect(declined).toMatchObject({ ok: true, status: 'declined', applied: false })
  const approved = await service.review({ knowledge, decision: 'approve' })
  expect(approved).toMatchObject({ ok: true, status: 'approved', applied: true })
  if (!declined.ok || !approved.ok) {
    throw new Error('decision_intent_fixture_missing')
  }
  expect(approved.approvalRef).not.toBe(declined.approvalRef)
  expect(await service.review({ knowledge, decision: 'approve' })).toMatchObject({
    ok: true,
    approvalRef: approved.approvalRef,
    applied: true
  })
  const room = repository.getRoomByIdempotencyKey('studio:knowledge-governance:v1')
  if (!room) {
    throw new Error('decision_intent_room_missing')
  }
  expect(repository.listAttentionItems(room.id)).toHaveLength(2)
  for (const [reference, status] of [
    [declined.approvalRef, 'declined'],
    [approved.approvalRef, 'approved']
  ]) {
    const [roomId, attentionId] = new URL(reference).pathname
      .slice(1)
      .split('/')
      .map(decodeURIComponent)
    expect(readStudioKnowledgeApprovalDecision(repository, roomId, attentionId)).toMatchObject({
      ok: true,
      status
    })
  }
})
