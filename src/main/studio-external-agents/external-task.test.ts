import { describe, expect, it } from 'vitest'
import { openCollaborationDatabase } from '../collaboration-kernel/collaboration-kernel-database'
import { ExternalTaskStore } from './external-task-store'
import { ExternalTaskDispatcher } from './grokbot-webhook-dispatch'

function fixture(response: number | Error = 200, perHour = 20) {
  const db = openCollaborationDatabase(':memory:')
  const events: unknown[] = []
  const store = new ExternalTaskStore(
    db,
    (event) => events.push(event),
    () => 1_800_000_000_000
  )
  let sends = 0
  const dispatcher = new ExternalTaskDispatcher(store, {
    credentials: () => ({ url: 'https://example.com/webhook', key: 'test-key' }),
    callbackOrigin: () => 'http://100.64.0.1:47821',
    parameters: () => ({ externalDispatchPerHour: perHour }),
    send: async () => {
      sends++
      if (response instanceof Error) {
        throw response
      }
      return { status: response }
    }
  })
  const create = () =>
    store.create({ requestedBy: 'operator', ticketId: 'ticket-1', task: 'Summarize this.' })
  return { db, store, dispatcher, events, create, sends: () => sends }
}

describe('external execution attempts', () => {
  it.each([
    [200, 'accepted'],
    [400, 'not_sent'],
    [429, 'not_sent'],
    [500, 'unknown'],
    [202, 'unknown'],
    [302, 'unknown']
  ])('classifies HTTP %s as %s', async (status, expected) => {
    const f = fixture(Number(status))
    try {
      expect((await f.dispatcher.dispatch(f.create().requestId)).status).toBe(expected)
      expect(f.events).toHaveLength(3)
    } finally {
      f.db.close()
    }
  })
  it('does not resend an uncertain attempt, including after restart', async () => {
    const f = fixture(new Error('timeout containing sensitive data'))
    try {
      const id = f.create().requestId
      expect((await f.dispatcher.dispatch(id)).status).toBe('unknown')
      await f.dispatcher.dispatch(id)
      expect(f.sends()).toBe(1)
      expect(JSON.stringify(f.events)).not.toContain('sensitive')
      const other = f.create()
      f.store.transition(other.requestId, ['queued'], 'sending', 'external_sending')
      f.store.reconcile()
      expect(f.store.get(other.requestId)?.status).toBe('unknown')
    } finally {
      f.db.close()
    }
  })
  it('enforces hourly limits before sending and retries with a new identity', async () => {
    const f = fixture(429, 1)
    try {
      const first = f.create()
      await f.dispatcher.dispatch(first.requestId)
      const retry = f.store.retry(first.requestId)
      expect(retry.requestId).not.toBe(first.requestId)
      expect(retry.retryOf).toBe(first.requestId)
      expect((await f.dispatcher.dispatch(retry.requestId)).reason).toBe('external_rate_limited')
      expect(f.sends()).toBe(1)
      expect(() => f.store.retry(f.create().requestId)).toThrow()
    } finally {
      f.db.close()
    }
  })
})

it('rejects illegal transitions and leaves unexpired accepted attempts unchanged', async () => {
  const f = fixture()
  try {
    const id = f.create().requestId
    expect(f.store.transition(id, ['queued'], 'completed', 'invalid')).toBeNull()
    await f.dispatcher.dispatch(id)
    f.store.reconcile()
    expect(f.store.get(id)?.status).toBe('accepted')
    expect(f.store.transition(id, ['accepted'], 'queued', 'invalid')).toBeNull()
  } finally {
    f.db.close()
  }
})

it('distinguishes a proved pre-connect failure from a timeout', async () => {
  const error = new Error('not connected', { cause: { code: 'ECONNREFUSED' } })
  const f = fixture(error)
  try {
    expect((await f.dispatcher.dispatch(f.create().requestId)).status).toBe('not_sent')
  } finally {
    f.db.close()
  }
})
