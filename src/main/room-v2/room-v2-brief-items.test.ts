import { afterEach, describe, expect, it } from 'vitest'
import { DECISION_MEMO_APPROVED_PREFIX } from '../../shared/studio-decision-memo'
import { WorkflowRunRecordSchema } from '../../shared/agent-studio/workflow-types'
import { stable } from './room-v2-native-delivery-records'
import { RoomV2BriefAutomation } from './room-v2-brief-automation'
import { RoomV2Repository } from './room-v2-repository'

const actor = { kind: 'operator' as const, id: 'owner' }
const at = '2026-11-08T05:00:00.000Z'
const repositories: RoomV2Repository[] = []
afterEach(() => repositories.splice(0).forEach((repository) => repository.close()))
function fixture(confidentiality: 'confidential' | 'non_confidential' = 'non_confidential') {
  const repository = new RoomV2Repository(':memory:')
  repositories.push(repository)
  repository.createRoom({
    schemaVersion: 2,
    id: 'room',
    idempotencyKey: 'room',
    kind: 'group',
    title: 'Room',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: actor,
    createdAt: at,
    updatedAt: at
  })
  repository.contextPolicy.configure('room', actor, {
    confidentiality,
    itemSessions: true,
    updatedAt: at
  })
  return repository
}

describe('Room brief context boundaries', () => {
  it('closes a daily item at its recorded local midnight and retains a callable reference', () => {
    const repository = fixture()
    const item = repository.briefs.items.begin(
      'room',
      actor,
      { kind: 'day', title: 'Daily', timeZone: 'Asia/Taipei', idempotencyKey: 'day' },
      new Date(at)
    )
    expect(repository.briefs.items.completed(new Date('2026-11-08T15:59:00Z'))).toEqual([])
    expect(repository.briefs.pendingReferences('room', actor)[0]?.link.arguments.reference.id).toBe(
      item.id
    )
    const completed = repository.briefs.items.completed(new Date('2026-11-08T16:00:00Z'))
    expect(completed).toHaveLength(1)
    expect(repository.briefs.items.completed(new Date('2026-11-09T16:00:00Z'))).toEqual(completed)
    expect(repository.briefs.pendingReferences('room', actor)).toEqual([])
    expect(repository.briefs.items.get('room', actor, item.id)?.closedAt).toBe(
      '2026-11-08T16:00:00.000Z'
    )
  })

  it('makes explicit chat starts idempotent and closes only after four idle hours', () => {
    const repository = fixture()
    const input = { kind: 'chat', title: 'Chat', idempotencyKey: 'chat' }
    const item = repository.briefs.items.begin('room', actor, input, new Date(at))
    expect(repository.briefs.items.begin('room', actor, input, new Date(at))).toEqual(item)
    expect(repository.briefs.items.completed(new Date('2026-11-08T08:59:00Z'))).toEqual([])
    expect(repository.briefs.items.completed(new Date('2026-11-08T09:00:00Z'))).toHaveLength(1)
  })

  it('rejects confidential context starts and cross-room or nonmember reads', () => {
    const repository = fixture('confidential')
    expect(() =>
      repository.briefs.items.begin('room', actor, {
        kind: 'chat',
        title: 'Private',
        idempotencyKey: 'private'
      })
    ).toThrow('room_item_sessions_disabled')
    const publicRepository = fixture()
    expect(() =>
      publicRepository.briefs.items.begin(
        'room',
        { kind: 'agent', id: 'outsider' },
        { kind: 'chat', title: 'Forged', idempotencyKey: 'forged' }
      )
    ).toThrow('room_brief_forbidden')
  })
  it('recognizes only the original approved decision memo receipt', () => {
    const repository = fixture()
    const append = (id: string, causationId: string) =>
      repository.appendEvent({
        schemaVersion: 2,
        id,
        idempotencyKey: id,
        roomId: 'room',
        type: 'system',
        actor,
        correlationId: 'discussion',
        causationId,
        body: `${DECISION_MEMO_APPROVED_PREFIX}reply`,
        createdAt: at
      })
    append('forged-prefix', 'reply')
    expect(repository.briefs.items.completed(new Date(at))).toEqual([])
    append(stable('room-memo-approved', 'reply'), 'reply')
    expect(repository.briefs.items.completed(new Date(at))).toEqual([
      { roomId: 'room', key: 'discussion:reply', completedAt: at }
    ])
  })

  it.each(['completed', 'failed', 'cancelled', 'running', 'waiting_approval'] as const)(
    'uses explicitly linked workflow runs and their original %s state',
    (status) => {
      const repository = fixture()
      const run = WorkflowRunRecordSchema.parse({
        schemaVersion: 1,
        workflowRunId: 'run',
        correlationId: 'run',
        status,
        definition: {
          schemaVersion: 1,
          workflowId: 'workflow',
          title: 'Routine',
          nodes: [{ id: 'task', kind: 'task', title: 'Task' }]
        },
        nodes: [{ nodeId: 'task', kind: 'task', status: 'queued', attempts: 0, updatedAt: at }],
        updatedAt: at
      })
      expect(repository.briefs.items.completed(new Date(at), [run])).toEqual([])
      expect(
        repository.briefs.items.completed(
          new Date(at),
          [run],
          [{ roomId: 'room', workflowRunId: 'run' }]
        )
      ).toHaveLength(['completed', 'failed', 'cancelled'].includes(status) ? 1 : 0)
      repository.appendEvent({
        schemaVersion: 2,
        id: 'run-start',
        idempotencyKey: 'run-start',
        roomId: 'room',
        type: 'system',
        actor,
        correlationId: 'run',
        sourceRef: { kind: 'workflow', id: 'run' },
        body: 'Run started',
        createdAt: at
      })
      const completed = repository.briefs.items.completed(new Date(at), [run])
      expect(completed).toHaveLength(['completed', 'failed', 'cancelled'].includes(status) ? 1 : 0)
      expect(completed.every((item) => item.roomId === 'room')).toBe(true)
    }
  )

  it('automatically drafts a closed chat once and never drafts after reclassification', async () => {
    const repository = fixture()
    repository.briefs.items.begin(
      'room',
      actor,
      { kind: 'chat', title: 'Chat', idempotencyKey: 'chat' },
      new Date(at)
    )
    let calls = 0
    const automation = new RoomV2BriefAutomation({
      repository,
      completed: () => repository.briefs.items.completed(new Date('2026-11-08T10:00:00Z')),
      generate: async (_roomId, guard) => {
        guard()
        calls += 1
      }
    })
    await automation.inspect()
    await automation.inspect()
    expect(calls).toBe(1)
    repository.briefs.items.begin(
      'room',
      actor,
      { kind: 'chat', title: 'Secret', idempotencyKey: 'secret' },
      new Date(at)
    )
    repository.contextPolicy.configure('room', actor, {
      confidentiality: 'confidential',
      itemSessions: false,
      updatedAt: at
    })
    await automation.inspect()
    expect(calls).toBe(1)
    await automation.close()
  })
})
