import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type {
  NativeChatQueueItem,
  NativeChatQueueSnapshot
} from '../../../../shared/native-chat-message-queue'
import {
  nativeChatQueueMessageId,
  projectNativeChatQueueDelivery,
  withTranscriptDelivery
} from './native-chat-message-delivery'

const scope = { hostKey: 'local' as const, binding: { agent: 'workbuddy', sessionId: 's1' } }

function item(id: string, patch: Partial<NativeChatQueueItem>): NativeChatQueueItem {
  return {
    ...scope,
    id,
    idempotencyKey: id,
    text: `message ${id}`,
    status: 'queued',
    createdAt: '2026-10-25T10:00:00.000Z',
    updatedAt: '2026-10-25T10:00:00.000Z',
    ...patch
  }
}

function snapshot(
  items: NativeChatQueueItem[],
  blockedReason?: NativeChatQueueSnapshot['blockedReason']
): NativeChatQueueSnapshot {
  return { ...scope, items, ...(blockedReason ? { blockedReason } : {}) }
}

function userRow(text: string, timestamp: number | null): NativeChatMessage {
  return {
    id: `row-${text}`,
    role: 'user',
    blocks: [{ type: 'text', text }],
    timestamp,
    source: 'transcript'
  }
}

describe('projectNativeChatQueueDelivery', () => {
  it('keeps a failed message the person must act on after the conversation that moved past it', () => {
    const created = Date.parse('2026-10-25T10:00:00.000Z')
    const later = created + 86_400_000
    const failed = item('failed-dm', {
      status: 'failed',
      failureKind: 'execution',
      errorCode: 'unverifiable',
      origin: {
        kind: 'agent_direct',
        fromAgentId: 'sender',
        fromName: '同事',
        dmId: 'dm',
        direction: 'request'
      }
    })
    const transcript = [userRow('earlier', created - 1000), userRow('much later', later)]
    const projection = projectNativeChatQueueDelivery(snapshot([failed]), transcript, new Map())
    expect(projection.messages[0]?.timestamp).toBeGreaterThan(later)
    expect(projection.delivery.get(nativeChatQueueMessageId('failed-dm'))?.state).toBe('failed')
  })

  it('keeps a passive reply at its own time in the conversation', () => {
    const reply = item('reply-at-time', {
      status: 'completed',
      origin: {
        kind: 'agent_direct',
        fromAgentId: 'sender',
        fromName: '同事',
        dmId: 'dm',
        direction: 'reply'
      }
    })
    const created = Date.parse('2026-10-25T10:00:00.000Z')
    const projection = projectNativeChatQueueDelivery(
      snapshot([reply]),
      [userRow('later', created + 60_000)],
      new Map()
    )
    expect(projection.messages[0]?.timestamp).toBe(created)
  })

  it('leaves passive replies older than a compacted window to the earlier history', () => {
    const origin = {
      kind: 'agent_direct' as const,
      fromAgentId: 'sender',
      fromName: '同事',
      dmId: 'dm',
      direction: 'reply' as const
    }
    const old = item('old-reply', { status: 'completed', origin })
    const fresh = item('fresh-reply', {
      status: 'completed',
      origin,
      createdAt: '2026-10-26T10:00:00.000Z'
    })
    const windowStart = Date.parse('2026-10-26T09:00:00.000Z')
    const transcript = [userRow('after compaction', windowStart)]
    const ids = (olderHistory: boolean) =>
      projectNativeChatQueueDelivery(
        snapshot([old, fresh]),
        transcript,
        new Map(),
        olderHistory
      ).messages.map((message) => message.id)
    expect(ids(true)).toEqual([nativeChatQueueMessageId('fresh-reply')])
    expect(ids(false)).toHaveLength(2)
  })

  it('shows a completed passive reply without inventing a provider turn or a resend action', () => {
    const reply = item('reply', {
      status: 'completed',
      text: '同事的回信',
      origin: {
        kind: 'agent_direct',
        fromAgentId: 'sender',
        fromName: '同事',
        dmId: 'dm',
        direction: 'reply'
      }
    })
    const projection = projectNativeChatQueueDelivery(snapshot([reply]), [], new Map())
    expect(projection.messages).toHaveLength(1)
    expect(projection.messages[0]?.blocks).toContainEqual({ type: 'text', text: '同事的回信' })
    expect(projection.delivery.get(nativeChatQueueMessageId(reply.id))).toMatchObject({
      state: 'sent',
      actions: [],
      origin: reply.origin
    })
    expect(projection.queued).toEqual([])
  })
  it('keeps main-owned direct-message provenance on queued and completed transcript rows', () => {
    const origin = {
      kind: 'agent_direct',
      fromAgentId: 'from',
      fromName: 'Sender',
      dmId: 'dm-1',
      direction: 'request'
    } as const
    const request = item('dm', { text: '【私信｜dm-1】\nhello', origin })
    expect(
      projectNativeChatQueueDelivery(snapshot([request]), [], new Map()).queued[0].delivery.origin
    ).toEqual(origin)
    const message = { ...userRow(request.text, null), turnId: 'turn' }
    const result = projectNativeChatQueueDelivery(
      snapshot([{ ...request, status: 'completed', turnId: 'turn' }]),
      [message],
      new Map()
    )
    expect(result.delivery.get(message.id)?.origin).toEqual(origin)
    expect(result.messages).toEqual([])
    expect(
      projectNativeChatQueueDelivery(
        snapshot([{ ...request, status: 'completed', turnId: 'other' }]),
        [message],
        new Map()
      ).delivery.size
    ).toBe(0)
    expect(projectNativeChatQueueDelivery(snapshot([]), [message], new Map()).delivery.size).toBe(0)
  })
  it('draws sent-but-unsettled messages as bubbles and keeps waiting ones above the composer', () => {
    const { messages, delivery, queued } = projectNativeChatQueueDelivery(
      snapshot([
        item('a', { status: 'completed' }),
        item('b', { status: 'dispatching' }),
        item('c', { status: 'queued' })
      ]),
      [],
      new Map()
    )
    expect(messages.map((message) => message.id)).toEqual([nativeChatQueueMessageId('b')])
    expect(messages[0]).toMatchObject({
      role: 'user',
      blocks: [{ type: 'text', text: 'message b' }]
    })
    expect(delivery.get(nativeChatQueueMessageId('b'))).toMatchObject({
      state: 'sending',
      actions: []
    })
    expect(delivery.has(nativeChatQueueMessageId('c'))).toBe(false)
    expect(queued).toEqual([
      {
        id: nativeChatQueueMessageId('c'),
        text: 'message c',
        imageCount: 0,
        delivery: { state: 'waiting', actions: ['steer', 'edit', 'delete'], itemId: 'c' }
      }
    ])
  })

  it('says a sending message waits for the session to be compacted first', () => {
    const { delivery } = projectNativeChatQueueDelivery(
      snapshot([item('b', { status: 'dispatching', preparation: 'compacting' })]),
      [],
      new Map()
    )
    expect(delivery.get(nativeChatQueueMessageId('b'))).toEqual({
      state: 'sending',
      reason: 'compacting',
      actions: [],
      itemId: 'b'
    })
  })

  it('says a message waits on another Agent’s folder and offers no steer', () => {
    const { queued } = projectNativeChatQueueDelivery(
      snapshot([item('c', { status: 'queued' })], 'folder_busy'),
      [],
      new Map()
    )
    expect(queued[0]?.delivery).toEqual({
      state: 'waiting',
      reason: 'folder_busy',
      actions: ['edit', 'delete'],
      itemId: 'c'
    })
  })

  it('leaves a sent message to the transcript once the transcript carries it', () => {
    const working = snapshot([item('a', { status: 'working', text: 'hello' })])
    expect(projectNativeChatQueueDelivery(working, [], new Map()).delivery.size).toBe(1)
    const carried = projectNativeChatQueueDelivery(
      working,
      [userRow('hello', Date.parse('2026-10-25T10:00:01.000Z'))],
      new Map()
    )
    expect(carried.messages).toEqual([])
    // An identical older prompt is a different send.
    const older = projectNativeChatQueueDelivery(
      working,
      [userRow('hello', Date.parse('2026-10-25T09:00:00.000Z'))],
      new Map()
    )
    expect(older.delivery.get(nativeChatQueueMessageId('a'))?.state).toBe('sent')
  })

  it('shows quota-refused and queued messages as waiting for recovery without raw errors or resend', () => {
    const { queued } = projectNativeChatQueueDelivery(
      snapshot(
        [
          item('a', { status: 'failed', failureKind: 'not_sent', errorCode: 'quota_exhausted' }),
          item('b', {})
        ],
        'quota_exhausted'
      ),
      [],
      new Map()
    )
    for (const id of ['a', 'b']) {
      const delivery = queued.find((entry) => entry.id === nativeChatQueueMessageId(id))?.delivery
      expect(delivery).toMatchObject({
        state: 'waiting',
        reason: 'quota_exhausted',
        actions: ['edit', 'delete']
      })
      expect(delivery?.detail).toBeUndefined()
    }
  })

  it('shows a failure inline with resend, edit and delete, and hides a replaced failure', () => {
    const { delivery } = projectNativeChatQueueDelivery(
      snapshot([
        item('a', {
          status: 'failed',
          failureKind: 'not_sent',
          errorCode: 'Authentication required'
        }),
        item('b', { status: 'failed', failureKind: 'execution', turnId: 't' }),
        item('c', { status: 'failed', failureKind: 'not_sent' }),
        item('d', { status: 'queued', retryOfItemId: 'c' })
      ]),
      [],
      new Map()
    )
    expect(delivery.get(nativeChatQueueMessageId('a'))).toMatchObject({
      state: 'failed',
      reason: 'not_sent',
      detail: 'Authentication required',
      actions: ['resend', 'edit', 'delete']
    })
    expect(delivery.get(nativeChatQueueMessageId('b'))).toMatchObject({
      reason: 'execution_failed',
      resendRepeatsSideEffects: true
    })
    expect(delivery.has(nativeChatQueueMessageId('c'))).toBe(false)
  })

  it('explains a model the account plan does not include instead of the raw provider text', () => {
    const { delivery } = projectNativeChatQueueDelivery(
      snapshot([
        item('a', {
          status: 'failed',
          failureKind: 'not_sent',
          errorCode: 'API Error: Fable 5.1 requires usage credits for this account'
        })
      ]),
      [],
      new Map()
    )
    const entry = delivery.get(nativeChatQueueMessageId('a'))
    expect(entry).toMatchObject({ state: 'failed', reason: 'model_unavailable' })
    expect(entry?.detail).toBeUndefined()
  })

  it('keeps model errors that a resend cannot fix to edit and delete', () => {
    const { delivery } = projectNativeChatQueueDelivery(
      snapshot([
        item('a', {
          status: 'failed',
          failureKind: 'not_sent',
          errorCode: 'grok_model_switch_unsupported'
        })
      ]),
      [],
      new Map()
    )
    expect(delivery.get(nativeChatQueueMessageId('a'))).toMatchObject({
      reason: 'model_unsupported',
      actions: ['edit', 'delete']
    })
  })

  it('shows the known unsent permission reconnect state without offering a futile resend', () => {
    const { delivery } = projectNativeChatQueueDelivery(
      snapshot([
        item('a', {
          status: 'failed',
          failureKind: 'not_sent',
          errorCode: 'native_tool_reconnect_required'
        })
      ]),
      [],
      new Map()
    )
    expect(delivery.get(nativeChatQueueMessageId('a'))).toMatchObject({
      state: 'failed',
      reason: 'permission_reconnect',
      actions: ['edit', 'delete']
    })
    expect(delivery.get(nativeChatQueueMessageId('a'))?.resendRepeatsSideEffects).toBeUndefined()
  })

  it('checks an unknown outcome first and only then offers the decision', () => {
    const unknown = snapshot([item('a', { status: 'unknown' })])
    expect(
      projectNativeChatQueueDelivery(unknown, [], new Map()).delivery.get(
        nativeChatQueueMessageId('a')
      )
    ).toMatchObject({ state: 'checking', actions: [] })
    expect(
      projectNativeChatQueueDelivery(unknown, [], new Map([['a', 'uncertain']])).delivery.get(
        nativeChatQueueMessageId('a')
      )
    ).toMatchObject({ state: 'maybe_sent', actions: ['resend', 'edit', 'delete'] })
  })

  it('explains why a queued message waits', () => {
    const behindFailure = projectNativeChatQueueDelivery(
      snapshot([item('a', { status: 'failed', failureKind: 'not_sent' }), item('b', {})]),
      [],
      new Map()
    )
    // Steering past a failure would skip the decision that failure is waiting for.
    expect(behindFailure.queued[0]?.delivery).toMatchObject({
      reason: 'blocked_by_failure',
      actions: ['edit', 'delete']
    })
    const afterRestart = projectNativeChatQueueDelivery(
      snapshot([item('b', {})], 'external_unknown'),
      [],
      new Map()
    )
    expect(afterRestart.queued[0]?.delivery).toMatchObject({
      reason: 'external_unknown',
      actions: ['continue', 'edit', 'delete']
    })
  })
})

describe('withTranscriptDelivery', () => {
  const rows = [userRow('first', 1), userRow('second', 2)]

  it('puts a transport error on the last message the person sent', () => {
    const delivery = withTranscriptDelivery(new Map(), rows, undefined, 'Authentication required')
    expect(delivery.get('row-second')).toMatchObject({
      state: 'failed',
      detail: 'Authentication required'
    })
  })

  it('does not repeat an error a queue bubble already explains', () => {
    const queued = new Map([
      ['queue:a', { state: 'failed' as const, reason: 'not_sent' as const, actions: [] }]
    ])
    expect(withTranscriptDelivery(queued, rows, undefined, 'boom').has('row-second')).toBe(false)
  })

  it('marks a launch prompt that never reached the terminal', () => {
    expect(
      withTranscriptDelivery(new Map(), rows, new Set(['row-first']), null).get('row-first')
    ).toMatchObject({ state: 'failed', reason: 'launch_not_delivered' })
  })
})
