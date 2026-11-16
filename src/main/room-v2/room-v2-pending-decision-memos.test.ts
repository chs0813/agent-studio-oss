import { expect, it } from 'vitest'
import { RoomV2Repository } from './room-v2-repository'
import { approveDecisionMemo } from './room-v2-decision-memo'
import { readPendingRoomActions } from '../studio-ops/studio-pending-room-actions'

it('reuses memo ownership checks and removes a memo when its original approval records completion', () => {
  const repository = new RoomV2Repository(':memory:')
  const now = new Date().toISOString()
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Decision Room',
    goal: 'Decide',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'operator' },
    createdAt: now,
    updatedAt: now
  })
  const request = repository.appendEvent({
    schemaVersion: 2,
    id: 'summary-request',
    roomId: 'room',
    idempotencyKey: 'summary-request',
    type: 'system',
    actor: { kind: 'operator', id: 'operator' },
    correlationId: 'discussion',
    targetAgentIds: ['moderator'],
    sourceRef: { kind: 'discussion_summary', id: 'discussion' },
    createdAt: now
  }).event
  const memo = { conclusion: 'Approve this plan', items: [], departments: [], disagreements: [] }
  const body = `\`\`\`studio-decision\n${JSON.stringify(memo)}\n\`\`\``
  for (const agentId of ['moderator', 'unrelated']) {
    repository.appendEvent({
      schemaVersion: 2,
      id: `memo-${agentId}`,
      roomId: 'room',
      idempotencyKey: `memo-${agentId}`,
      type: 'message',
      actor: { kind: 'agent', id: agentId },
      correlationId: 'discussion',
      causationId: request.id,
      body,
      createdAt: now
    })
  }
  try {
    const read = () =>
      readPendingRoomActions(
        repository,
        (id) => id,
        () => false
      )
    expect(read()).toMatchObject([
      {
        id: 'memo:memo-moderator',
        actor: 'moderator',
        location: 'Decision Room',
        summary: memo.conclusion,
        target: { kind: 'decision_memo', roomId: 'room', eventId: 'memo-moderator' }
      }
    ])
    approveDecisionMemo(repository, { roomId: 'room', eventId: 'memo-moderator' }, new Date(now))
    expect(read()).toEqual([])
    expect(
      repository.listPendingDecisionMemoEvents().some((event) => event.id === 'memo-moderator')
    ).toBe(false)
  } finally {
    repository.close()
  }
})

it('hides superseded summaries while preserving the final report after a declined extension', () => {
  const repository = new RoomV2Repository(':memory:')
  const createdAt = new Date().toISOString()
  const base = {
    schemaVersion: 2 as const,
    roomId: 'room',
    correlationId: 'discussion',
    createdAt
  }
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Discussion',
    goal: 'Decide',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'operator' },
    createdAt,
    updatedAt: createdAt
  })
  const summary = (id: string, extensionApprovalId?: string) => {
    repository.appendEvent({
      ...base,
      id,
      idempotencyKey: id,
      type: 'message',
      actor: { kind: 'operator', id: 'operator' },
      targetAgentIds: ['host'],
      sourceRef: { kind: 'discussion_summary', id: 'discussion' },
      discussionDecision: {
        startId: 'discussion',
        reviewerAgentId: null,
        round: 3,
        extensionApprovalId
      }
    })
    repository.appendEvent({
      ...base,
      id: `${id}-reply`,
      idempotencyKey: `${id}-reply`,
      type: 'message',
      actor: { kind: 'agent', id: 'host' },
      causationId: id,
      body: 'report'
    })
  }
  try {
    summary('initial')
    expect(repository.listPendingDecisionMemoEvents().map((event) => event.id)).toContain(
      'initial-reply'
    )
    repository.appendEvent({
      ...base,
      id: 'extension',
      idempotencyKey: 'extension',
      type: 'system',
      actor: { kind: 'agent', id: 'host' },
      discussionExtension: {
        startId: 'discussion',
        issueIds: ['1'],
        rounds: 1,
        baseRound: 3,
        reviewerAgentId: null,
        expiresAt: createdAt
      }
    })
    expect(repository.listPendingDecisionMemoEvents()).toEqual([])
    summary('final', 'declined')
    expect(repository.listPendingDecisionMemoEvents().map((event) => event.id)).toEqual(
      expect.arrayContaining(['final', 'final-reply'])
    )
    expect(repository.listPendingDecisionMemoEvents().map((event) => event.id)).not.toContain(
      'initial-reply'
    )
  } finally {
    repository.close()
  }
})
