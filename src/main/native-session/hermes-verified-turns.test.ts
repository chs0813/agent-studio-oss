import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { HermesVerifiedTurns } from './hermes-verified-turns'
import type { HermesDurableReceipt } from './hermes-durable-receipt'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { HermesReceiptAddress } from './hermes-durable-receipt'

afterEach(() => vi.useRealTimers())

it('keeps request provenance on the owned receipt turn and removes it when cancelled', async () => {
  const f = fixture()
  const requestOrigin = {
    owner: 'native_chat_queue' as const,
    requestId: 'source',
    attemptId: 'retry'
  }
  await f.turns.send(f.binding, 'runtime', 'request', {
    requestOrigin,
    beforeSend: () => undefined
  })
  requestOrigin.attemptId = 'mutated'
  expect(f.turns.activeRequestOrigin('stored')).toEqual({
    owner: 'native_chat_queue',
    requestId: 'source',
    attemptId: 'retry'
  })
  expect(JSON.stringify(f.request.mock.calls)).not.toContain('requestOrigin')
  f.turns.cancel('stored')
  expect(f.turns.activeRequestOrigin('stored')).toBeUndefined()
  f.turns.close()
})
function fixture(timeoutMs: number | undefined = 100) {
  vi.useFakeTimers()
  const binding = { agent: 'hermes' as const, sessionId: 'stored' }
  const events: NativeSessionEvent[] = []
  let status = 'idle'
  let key = 'stored'
  let receipt: HermesDurableReceipt | null = null
  const read = vi.fn(
    (
      _binding: NativeSessionBinding,
      _prompt: string,
      _scope?: 'historical',
      _address?: HermesReceiptAddress
    ) => receipt
  )
  const request = vi.fn(async (method: string) =>
    method === 'session.active_list'
      ? { sessions: [{ id: 'runtime', session_key: key, status }] }
      : { status: 'streaming' }
  )
  const turns = new HermesVerifiedTurns({
    request,
    read,
    emit: (event) => events.push(event),
    pollMs: 10,
    timeoutMs
  })
  return {
    turns,
    binding,
    request,
    read,
    events,
    status: (value: string) => {
      status = value
    },
    key: (value: string) => {
      key = value
    },
    receipt: () => {
      receipt = { userRowId: 1, assistantRowId: 2, text: 'current final' }
    }
  }
}

it('emits a proven failure only after the exact durable boundary is rechecked while idle', async () => {
  const f = fixture()
  await f.turns.send(f.binding, 'runtime', 'request')
  f.read.mockReturnValue({ userRowId: 1, assistantRowId: 2, text: '', terminalFailure: true })
  await vi.advanceTimersByTimeAsync(20)
  expect(f.events.at(-1)).toMatchObject({
    terminalFailure: true,
    error: 'hermes_receipt_native_failed',
    lifecycle: { state: 'interrupted' }
  })
  expect(f.events.some((event) => event.message)).toBe(false)
  f.turns.close()
})

it('does not interrupt long native work when no total-turn deadline is configured', async () => {
  const f = fixture()
  const unbounded = new HermesVerifiedTurns({
    request: f.request,
    read: f.read,
    emit: (event) => f.events.push(event),
    pollMs: 1000
  })
  await unbounded.send(f.binding, 'runtime', 'long local production')
  f.status('working')
  await vi.advanceTimersByTimeAsync(241000)
  expect(f.events.some((event) => event.lifecycle?.state === 'interrupted')).toBe(false)
  f.status('idle')
  f.receipt()
  await vi.advanceTimersByTimeAsync(1000)
  expect(f.events.at(-1)?.lifecycle?.state).toBe('completed')
  unbounded.close()
  f.turns.close()
})

describe('Hermes verified turns', () => {
  it('verifies provider summary rows and cold-rechecks the same saved final without sending', async () => {
    const f = fixture()
    const final = { userRowId: 11, assistantRowId: 14, text: 'structured artifact reference' }
    f.read.mockImplementation((_binding, _prompt, _scope, address) =>
      address?.assistantRowId === 14 &&
      (address.userRowId === undefined || address.userRowId === 11)
        ? final
        : null
    )
    const sent = await f.turns.send(f.binding, 'runtime', 'whole film')
    const payload = {
      status: 'complete',
      persisted_turn: {
        user_row_id: 11,
        final_assistant_row_id: 14,
        row_ids: [11, 12, 13, 14],
        complete: false
      }
    }
    f.turns.acceptPersistedTurn('other', 'runtime', payload)
    f.turns.acceptPersistedTurn('stored', 'other-runtime', payload)
    await vi.advanceTimersByTimeAsync(10)
    expect(f.events.at(-1)?.lifecycle?.state).toBe('working')
    f.turns.acceptPersistedTurn('stored', 'runtime', payload)
    f.status('working')
    await vi.advanceTimersByTimeAsync(10)
    expect(f.events.at(-1)?.lifecycle?.state).toBe('working')
    f.status('idle')
    await vi.advanceTimersByTimeAsync(10)
    const messageId = `${sent.turnId}:row:14`
    expect(f.events.at(-1)).toMatchObject({
      message: { id: messageId },
      lifecycle: { state: 'completed', turnId: sent.turnId }
    })
    const calls = f.request.mock.calls.length
    expect(
      await f.turns.verifyDurableTurn(f.binding, 'runtime', sent.turnId, 'whole film', messageId)
    ).toEqual({ reply: final.text, messageId: '14' })
    expect(
      f.request.mock.calls.slice(calls).every(([method]) => method === 'session.active_list')
    ).toBe(true)
    await expect(
      f.turns.verifyDurableTurn(f.binding, 'runtime', sent.turnId, 'whole film', 'other:row:14')
    ).rejects.toThrow('hermes_receipt_message_invalid')
    f.turns.close()
  })

  it('uses a stable Room marker and verifies it without resubmitting', async () => {
    const f = fixture()
    const sent = await f.turns.send(f.binding, 'runtime', 'question', {
      beforeSend: () => {},
      roomWakeId: 'room-v2-wake-abc'
    })
    expect(sent.turnId).toBe('hermes-receipt:room-v2-wake-abc')
    f.turns.close()
    const review = fixture()
    review.receipt()
    expect(
      await review.turns.verifyDurableTurn(review.binding, 'runtime', sent.turnId, 'question')
    ).toEqual({ reply: 'current final', messageId: '2' })
    expect(review.read).toHaveBeenCalledWith(
      review.binding,
      `[Studio message reference: ${sent.turnId}; metadata only, do not echo.]\n\nquestion`,
      'historical'
    )
    expect(review.request).not.toHaveBeenCalledWith('prompt.submit', expect.anything())
    review.turns.close()
  })

  it('exposes only current receipt-turn activity for gateway event attribution', async () => {
    const f = fixture()
    expect(f.turns.hasActiveTurn()).toBe(false)
    await f.turns.send(f.binding, 'runtime', 'question')
    expect(f.turns.hasActiveTurn()).toBe(true)
    expect(f.turns.hasActiveTurn(f.binding.sessionId)).toBe(true)
    expect(f.turns.hasActiveTurn('other')).toBe(false)
    f.turns.cancel(f.binding.sessionId)
    expect(f.turns.hasActiveTurn()).toBe(false)
  })

  it('completes only with marked durable history and fresh idle identity', async () => {
    const f = fixture()
    const sent = await f.turns.send(f.binding, 'runtime', 'question')
    expect(f.request).toHaveBeenCalledWith(
      'prompt.submit',
      expect.objectContaining({
        session_id: 'runtime',
        text: expect.stringContaining(sent.turnId)
      })
    )
    f.status('working')
    f.receipt()
    await vi.advanceTimersByTimeAsync(15)
    expect(f.events.some((e) => e.lifecycle?.state === 'completed')).toBe(false)
    f.status('idle')
    await vi.advanceTimersByTimeAsync(15)
    expect(f.events.at(-1)).toMatchObject({
      binding: f.binding,
      lifecycle: { state: 'completed', turnId: sent.turnId },
      message: { blocks: [{ type: 'text', text: 'current final' }] }
    })
    expect(vi.getTimerCount()).toBe(0)
    f.turns.close()
  })

  it('cannot complete from idle alone, and expires with cleanup', async () => {
    const f = fixture()
    await f.turns.send(f.binding, 'runtime', 'question')
    await vi.advanceTimersByTimeAsync(110)
    expect(f.events.at(-1)?.error).toBe('hermes_receipt_timeout')
    expect(f.events.at(-1)?.lifecycle?.state).toBe('interrupted')
    expect(f.events.some((e) => e.lifecycle?.state === 'completed')).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects concurrent sends before a second provider effect', async () => {
    const f = fixture()
    await f.turns.send(f.binding, 'runtime', 'question')
    await expect(f.turns.send(f.binding, 'runtime', 'another')).rejects.toThrow(
      'hermes_receipt_busy'
    )
    expect(f.request.mock.calls.filter(([method]) => method === 'prompt.submit')).toHaveLength(1)
    f.turns.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects rotated or mismatched provider session before sending', async () => {
    const f = fixture()
    f.key('other')
    await expect(f.turns.send(f.binding, 'runtime', 'question')).rejects.toThrow(
      'hermes_receipt_identity_changed'
    )
    expect(f.request.mock.calls.some(([method]) => method === 'prompt.submit')).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('fences rotation while awaiting a reply', async () => {
    const f = fixture()
    await f.turns.send(f.binding, 'runtime', 'question')
    f.key('other')
    f.receipt()
    await vi.advanceTimersByTimeAsync(15)
    expect(f.events.at(-1)?.error).toBe('hermes_receipt_identity_changed')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cleans up after a durable read failure without logging provider data', async () => {
    const f = fixture()
    await f.turns.send(f.binding, 'runtime', 'question')
    f.read.mockImplementation(() => {
      throw new Error('private path and SQL error')
    })
    await vi.advanceTimersByTimeAsync(15)
    expect(f.events.at(-1)?.error).toBe('hermes_receipt_unconfirmed')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects an unsupported acknowledgment, never re-sends', async () => {
    const f = fixture()
    f.request.mockImplementation(async (method) =>
      method === 'session.active_list'
        ? { sessions: [{ id: 'runtime', session_key: 'stored', status: 'idle' }] }
        : { status: 'queued' }
    )
    await expect(f.turns.send(f.binding, 'runtime', 'question')).rejects.toThrow(
      'hermes_receipt_not_accepted'
    )
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not publish or re-arm after close during a pending probe', async () => {
    const f = fixture()
    await f.turns.send(f.binding, 'runtime', 'question')
    let resolve!: (value: {
      sessions: { id: string; session_key: string; status: string }[]
    }) => void
    f.request.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r
        })
    )
    await vi.advanceTimersByTimeAsync(10)
    f.turns.close()
    const count = f.events.length
    resolve({ sessions: [{ id: 'runtime', session_key: 'stored', status: 'idle' }] })
    await vi.advanceTimersByTimeAsync(200)
    expect(f.events).toHaveLength(count)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('deadline releases a turn even while a status RPC remains pending', async () => {
    const f = fixture()
    await f.turns.send(f.binding, 'runtime', 'question')
    let resolve!: (value: {
      sessions: { id: string; session_key: string; status: string }[]
    }) => void
    f.request.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r
        })
    )
    await vi.advanceTimersByTimeAsync(110)
    expect(f.events.at(-1)?.error).toBe('hermes_receipt_timeout')
    const count = f.events.length
    resolve({ sessions: [{ id: 'runtime', session_key: 'stored', status: 'idle' }] })
    await vi.advanceTimersByTimeAsync(100)
    expect(f.events).toHaveLength(count)
    expect(vi.getTimerCount()).toBe(0)
  })
})
