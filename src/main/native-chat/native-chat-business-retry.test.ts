import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { nativeChatQueueItemId } from './native-chat-message-queue-identity'
import { findNativeQueueAttempt } from './native-chat-message-queue-attempt'
import { NativeChatMessageQueueStore } from './native-chat-message-queue-store'
import { retryNativeQueueItem } from './native-chat-message-queue-admission'

const sha = (text: string) => `sha256:${createHash('sha256').update(text).digest('hex')}`
function fixture() {
  const original: NativeChatQueueItem = {
    id: 'original',
    hostKey: 'local',
    binding: { agent: 'codex', sessionId: 'session' },
    idempotencyKey: 'request',
    text: 'frozen request',
    status: 'completed',
    turnId: 'turn',
    createdAt: '',
    updatedAt: ''
  }
  const id = nativeChatQueueItemId(nativeChatQueueScopeKey(original), `retry:${original.id}`)
  const child = {
    ...original,
    id,
    idempotencyKey: `retry:${original.id}`,
    retryOfItemId: original.id,
    status: 'queued' as const,
    turnId: undefined,
    text: 'new attempt request',
    easelRetry: {
      parentTurnId: 'turn',
      parentTextSha256: sha(original.text),
      textSha256: sha('new attempt request'),
      reportSha256: sha('verified failure'),
      baseReportPath: 'outputs/easel-task-run/build/stage-report.json',
      failedReportPath: 'outputs/easel-task-run/build/stage-report.json',
      attemptReportPath: `outputs/easel-task-run/build/attempts/${id}/stage-report.json`
    }
  }
  return { original, child }
}

describe('verified Easel business failure attempt lineage', () => {
  it('preserves a completed parent and follows its separate durable attempt', () => {
    const { original, child } = fixture()
    expect(findNativeQueueAttempt(original, [original, child])).toEqual(child)
    expect(original.status).toBe('completed')
    expect(original.text).toBe('frozen request')
  })
  it.each([
    'parentTurnId',
    'parentTextSha256',
    'textSha256',
    'failedReportPath',
    'attemptReportPath'
  ] as const)('rejects a changed %s', (key) => {
    const { original, child } = fixture()
    child.easelRetry[key] = 'changed'
    expect(() => findNativeQueueAttempt(original, [original, child])).toThrow('lineage_conflict')
  })
  it('never enables generic completed retries without verified evidence', () => {
    const { original, child } = fixture()
    const { easelRetry: _proof, ...unverified } = child
    expect(() => findNativeQueueAttempt(original, [original, unverified])).toThrow(
      'lineage_conflict'
    )
  })
  it('continues ordinary execution failure attempts with unchanged text', () => {
    const { original, child } = fixture()
    original.status = 'failed'
    original.failureKind = 'execution'
    const { easelRetry: _proof, ...ordinary } = child
    ordinary.text = original.text
    expect(findNativeQueueAttempt(original, [original, ordinary])).toEqual(ordinary)
  })
})

it('follows a confirmed quota refusal even without an executed turn, preserving message origin', () => {
  const { original: base, child: next } = fixture()
  const origin = {
    kind: 'agent_direct',
    fromAgentId: 'a',
    fromName: 'A',
    dmId: 'dm-1',
    direction: 'request'
  } as const
  const original: NativeChatQueueItem = {
    ...base,
    status: 'failed',
    errorCode: 'quota_exhausted',
    failureKind: 'not_sent',
    turnId: undefined,
    origin,
    createdAt: '2026-10-31T00:00:00Z',
    updatedAt: '2026-10-31T00:00:00Z'
  }
  const child: NativeChatQueueItem = { ...next, text: original.text, easelRetry: undefined, origin }
  expect(findNativeQueueAttempt(original, [original, child])).toEqual(child)
  expect(() =>
    findNativeQueueAttempt(original, [
      original,
      { ...child, origin: { ...origin, fromAgentId: 'other' } }
    ])
  ).toThrow('lineage_conflict')
  const store = new NativeChatMessageQueueStore(':memory:')
  store.insert(nativeChatQueueScopeKey(original), original)
  try {
    const result = retryNativeQueueItem({
      store,
      scope: original,
      itemId: original.id,
      mode: 'new_attempt',
      requeue: () => {
        throw new Error('must preserve refused attempt')
      },
      enqueueAttempt: (input, parentId) => {
        expect(input.origin).toEqual(origin)
        expect(parentId).toBe(original.id)
        return child
      }
    })
    expect(result.id).not.toBe(original.id)
    expect(store.get(original.id)?.status).toBe('failed')
  } finally {
    store.close()
  }
})
