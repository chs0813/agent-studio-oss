import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { nativeChatQueueScopeKey } from '../../shared/native-chat-message-queue'
import { nativeChatQueueItemId } from './native-chat-message-queue-identity'
import { findNativeQueueAttempt } from './native-chat-message-queue-attempt'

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
