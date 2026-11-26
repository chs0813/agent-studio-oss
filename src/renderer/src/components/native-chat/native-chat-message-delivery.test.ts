import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import type {
  NativeChatQueueItem,
  NativeChatQueueSnapshot
} from '../../../../shared/native-chat-message-queue'
import {
  nativeChatHistoryHoldsQueueItem,
  nativeChatQueueItemsBeyondWindow
} from './native-chat-queue-transcript-match'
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
    expect(projection.delivery.get(nativeChatQueueMessageId('failed-dm'))?.state).toBe(
      'interrupted'
    )
  })

  it('says a received message whose run stopped on an error was received, and lets the chat carry on', () => {
    const created = Date.parse('2026-10-25T10:00:00.000Z')
    const stopped = item('stopped', {
      status: 'failed',
      failureKind: 'execution',
      errorCode: 'native_chat_queue_dispatch_failed',
      errorDetail: 'model request failed: stream ended unexpectedly'
    })
    const followUp = item('follow-up', {
      text: '请继续做完',
      createdAt: '2026-10-25T11:00:00.000Z'
    })
    const transcript = [
      userRow('message stopped', created + 1000),
      userRow('steps', created + 2000)
    ]
    const projection = projectNativeChatQueueDelivery(
      snapshot([stopped, followUp]),
      transcript,
      new Map()
    )
    // The prompt the transcript shows carries the status; no second copy below its output.
    expect(projection.messages).toEqual([])
    expect(projection.delivery.get('row-message stopped')).toMatchObject({
      state: 'interrupted',
      reason: 'execution_failed',
      detail: 'model request failed: stream ended unexpectedly',
      actions: ['follow_up', 'resend', 'delete'],
      resendRepeatsSideEffects: true,
      itemId: 'stopped'
    })
    // The follow-up is not held behind the stopped run.
    expect(projection.queued.map((entry) => entry.delivery.reason)).toEqual([undefined])
  })

  it('treats a message the usage limit refused after the agent recorded it as received, in place', () => {
    const created = Date.parse('2026-10-25T10:00:00.000Z')
    const refused = item('q', {
      status: 'failed',
      failureKind: 'not_sent',
      errorCode: 'quota_exhausted'
    })
    const projection = projectNativeChatQueueDelivery(
      snapshot([refused]),
      [userRow('message q', created + 1000)],
      new Map()
    )
    // Not a second "not sent" copy: the agent has it, so carry on rather than resend.
    expect(projection.messages).toEqual([])
    expect(projection.delivery.get('row-message q')).toMatchObject({
      state: 'interrupted',
      reason: 'quota_stopped',
      actions: ['follow_up', 'delete'],
      itemId: 'q'
    })
  })

  it('still holds later messages behind one that never reached the agent', () => {
    const unsent = item('unsent', {
      status: 'failed',
      failureKind: 'not_sent',
      errorCode: 'native_chat_queue_provider_unavailable'
    })
    const next = item('next', { createdAt: '2026-10-25T11:00:00.000Z' })
    const projection = projectNativeChatQueueDelivery(snapshot([unsent, next]), [], new Map())
    expect(projection.delivery.get(nativeChatQueueMessageId('unsent'))?.state).toBe('failed')
    expect(projection.queued[0]?.delivery.reason).toBe('blocked_by_failure')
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

  it('hides passive replies folded into a later prompt or older than the last turn of an untimed transcript', () => {
    const origin = {
      kind: 'agent_direct' as const,
      fromAgentId: 'sender',
      fromName: '同事',
      dmId: 'dm',
      direction: 'reply' as const
    }
    const folded = item('folded', { status: 'completed', origin })
    const old = item('old', { status: 'completed', origin, createdAt: '2026-10-25T11:00:00.000Z' })
    const turn = item('turn', {
      status: 'completed',
      turnId: 't1',
      createdAt: '2026-10-25T12:00:00.000Z',
      notificationContext: { itemIds: ['folded'], text: 'notice' }
    })
    const fresh = item('fresh', {
      status: 'completed',
      origin,
      createdAt: '2026-10-25T13:00:00.000Z'
    })
    const ids = (transcript: NativeChatMessage[]) =>
      projectNativeChatQueueDelivery(
        snapshot([folded, old, turn, fresh]),
        transcript,
        new Map()
      ).messages.map((message) => message.id)
    expect(ids([userRow('untimed', null)])).toEqual([nativeChatQueueMessageId('fresh')])
    expect(ids([userRow('timed', Date.parse('2026-10-25T09:00:00.000Z'))])).toEqual([
      nativeChatQueueMessageId('old'),
      nativeChatQueueMessageId('fresh')
    ])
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

  it('does not redraw a sent prompt below its own output once a long turn pushes it out of the window', () => {
    const working = snapshot([
      item('a', { status: 'submitted', text: 'start E11' }),
      item('q', { status: 'queued', text: 'later' })
    ])
    const window = [userRow('tool output', null)]
    // Without older history, the missing prompt is the only record and keeps its bubble.
    expect(nativeChatQueueItemsBeyondWindow(working, window, false)).toEqual([])
    const beyond = nativeChatQueueItemsBeyondWindow(working, window, true)
    expect(beyond.map((entry) => entry.id)).toEqual(['a'])
    expect(nativeChatHistoryHoldsQueueItem(beyond[0], [userRow('start E11', null)])).toBe(true)
    expect(nativeChatHistoryHoldsQueueItem(beyond[0], [userRow('other', null)])).toBe(false)
    const unresolved = projectNativeChatQueueDelivery(working, window, new Map(), true)
    expect(unresolved.delivery.has(nativeChatQueueMessageId('a'))).toBe(true)
    const proven = projectNativeChatQueueDelivery(working, window, new Map(), true, new Set(['a']))
    expect(proven.messages).toEqual([])
    expect(proven.delivery.has(nativeChatQueueMessageId('a'))).toBe(false)
    expect(proven.queued.map((entry) => entry.id)).toContain(nativeChatQueueMessageId('q'))
  })

  it('shows a quota stop as an ordinary failure the user can resend after the reset', () => {
    const { delivery, queued } = projectNativeChatQueueDelivery(
      snapshot([
        item('a', { status: 'failed', failureKind: 'not_sent', errorCode: 'quota_exhausted' })
      ]),
      [],
      new Map()
    )
    const entry =
      queued.find((candidate) => candidate.id === nativeChatQueueMessageId('a'))?.delivery ??
      [...delivery.values()].find((candidate) => candidate.itemId === 'a')
    expect(entry).toMatchObject({
      state: 'failed',
      reason: 'quota_exhausted',
      actions: ['resend', 'edit', 'delete']
    })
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

  it('shows a reserve-held private message as waiting and never offers an origin-losing edit', () => {
    const origin = {
      kind: 'agent_direct' as const,
      fromAgentId: 'sender',
      fromName: '同事',
      dmId: 'dm',
      direction: 'request' as const
    }
    const held = projectNativeChatQueueDelivery(
      { ...snapshot([item('dm', { origin })]), wakeHeldItemIds: ['dm'] },
      [],
      new Map()
    )
    expect(held.queued[0]?.delivery).toMatchObject({
      reason: 'wake_reserve',
      actions: ['steer', 'delete']
    })
  })

  it('shows a supplement taken into the reply in progress as plainly sent, with no merge label', () => {
    const projected = projectNativeChatQueueDelivery(
      snapshot([
        item('active', { status: 'working' }),
        item('merged', { merge: { intoItemId: 'active', via: 'inject' } }),
        item('writing', { merge: { intoItemId: 'active', via: 'inject', pending: true } }),
        item('later', { steerWaitingFor: 'active' })
      ]),
      [],
      new Map()
    )
    const delivery = (id: string) =>
      projected.queued.find((entry) => entry.id === nativeChatQueueMessageId(id))?.delivery ??
      projected.delivery.get(nativeChatQueueMessageId(id))
    expect(delivery('merged')).toEqual({ state: 'sent', actions: [], itemId: 'merged' })
    expect(delivery('writing')).toEqual({ state: 'sending', actions: [], itemId: 'writing' })
    expect(delivery('later')).toMatchObject({
      state: 'waiting',
      actions: ['steer', 'edit', 'delete']
    })
    expect(delivery('later')?.reason).toBeUndefined()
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

  it('keeps a turn the agent already answered as sent, with the error beside it', () => {
    const answered = [
      ...rows,
      { ...userRow('reply', 3), id: 'row-reply', role: 'assistant' as const }
    ]
    expect(
      withTranscriptDelivery(new Map(), answered, undefined, "You've hit your 5-hour limit").get(
        'row-second'
      )
    ).toMatchObject({ state: 'sent', detail: "You've hit your 5-hour limit" })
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
