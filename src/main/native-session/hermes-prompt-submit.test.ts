import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import {
  handleFrame,
  rejectPending,
  type GatewaySocket,
  type HermesGatewayState
} from './hermes-gateway-support'
import { submitHermesPrompt } from './hermes-prompt-submit'

function requestId(raw: string): string {
  const frame: unknown = JSON.parse(raw)
  if (
    typeof frame !== 'object' ||
    frame === null ||
    !('id' in frame) ||
    typeof frame.id !== 'string'
  ) {
    throw new Error('test request id missing')
  }
  return frame.id
}

function fixture(onSend?: (raw: string) => void): {
  state: HermesGatewayState
  events: NativeSessionEvent[]
} {
  const events: NativeSessionEvent[] = []
  const socket: GatewaySocket = {
    readyState: 1,
    send: vi.fn(),
    close: vi.fn(),
    on: vi.fn(),
    off: vi.fn()
  }
  const state: HermesGatewayState = {
    socket,
    pending: new Map(),
    runtimeIds: new Map([
      ['stored-1', 'runtime-1'],
      ['stored-2', 'runtime-2']
    ]),
    turnIds: new Map(),
    hasReceiptTurn: () => false,
    assistantText: new Map(),
    emit: (event) => events.push(event),
    appendHistory: vi.fn(),
    requestTimeoutMs: 1000
  }
  socket.send =
    onSend ??
    ((raw) => {
      const id = requestId(raw)
      queueMicrotask(() =>
        handleFrame(state, JSON.stringify({ id, result: { status: 'streaming' } }))
      )
    })
  return { state, events }
}

function event(state: HermesGatewayState, type: string, text: string, sessionId?: string): void {
  handleFrame(
    state,
    JSON.stringify({
      method: 'event',
      params: {
        type,
        ...(sessionId ? { session_id: sessionId } : {}),
        payload: { text }
      }
    })
  )
}

describe('Hermes ordinary prompt event ownership', () => {
  it.each(['reply', 'disconnect'] as const)(
    'keeps a connected prompt alive beyond 30 minutes until %s',
    async (outcome) => {
      vi.useFakeTimers()
      let id = ''
      const { state, events } = fixture((raw) => {
        id = requestId(raw)
      })
      try {
        const receipt = submitHermesPrompt(
          state,
          { agent: 'hermes', sessionId: 'stored-1' },
          'runtime-1',
          'long turn'
        )
        await vi.advanceTimersByTimeAsync(31 * 60_000)
        expect(state.turnIds.get('stored-1')).toBe(receipt.turnId)
        expect(events.some((entry) => entry.lifecycle?.state === 'interrupted')).toBe(false)
        if (outcome === 'reply') {
          handleFrame(state, JSON.stringify({ id, result: { status: 'streaming' } }))
          event(state, 'message.complete', 'late exact answer', 'runtime-1')
          expect(events.at(-1)?.lifecycle).toMatchObject({
            state: 'completed',
            turnId: receipt.turnId
          })
        } else {
          rejectPending(state, new Error('peer closed'))
          expect(events.at(-1)?.lifecycle).toMatchObject({
            state: 'interrupted',
            turnId: receipt.turnId
          })
        }
        expect(state.pending.size).toBe(0)
      } finally {
        rejectPending(state, new Error('closed'))
        await Promise.resolve()
        vi.useRealTimers()
      }
    }
  )

  it('shows working before the first token and routes sequential untagged turns to the active session', () => {
    const { state, events } = fixture()
    const first = submitHermesPrompt(
      state,
      { agent: 'hermes', sessionId: 'stored-1' },
      'runtime-1',
      'one'
    )
    expect(events.at(-1)?.lifecycle).toMatchObject({ state: 'working', turnId: first.turnId })
    event(state, 'message.delta', 'first')
    event(state, 'message.complete', 'first')
    expect(state.turnIds.size).toBe(0)

    const second = submitHermesPrompt(
      state,
      { agent: 'hermes', sessionId: 'stored-2' },
      'runtime-2',
      'two'
    )
    event(state, 'message.complete', 'second')
    expect(second.turnId).not.toBe(first.turnId)
    expect(events.filter((item) => item.lifecycle?.state === 'completed')).toEqual([
      expect.objectContaining({ binding: expect.objectContaining({ sessionId: 'stored-1' }) }),
      expect.objectContaining({ binding: expect.objectContaining({ sessionId: 'stored-2' }) })
    ])
    expect(state.turnIds.size).toBe(0)
  })

  it('fails closed when an untagged event arrives during two active turns', () => {
    const { state, events } = fixture()
    submitHermesPrompt(state, { agent: 'hermes', sessionId: 'stored-1' }, 'runtime-1', 'one')
    submitHermesPrompt(state, { agent: 'hermes', sessionId: 'stored-2' }, 'runtime-2', 'two')
    event(state, 'message.delta', 'ambiguous')
    expect(events.filter((item) => item.lifecycle?.state === 'interrupted')).toEqual([
      expect.objectContaining({ binding: expect.objectContaining({ sessionId: 'stored-1' }) }),
      expect.objectContaining({ binding: expect.objectContaining({ sessionId: 'stored-2' }) })
    ])
    expect(events.some((item) => item.message?.role === 'assistant')).toBe(false)
    expect(state.turnIds.size).toBe(0)
    event(state, 'message.complete', 'late', 'runtime-1')
    expect(events.some((item) => item.lifecycle?.state === 'completed')).toBe(false)
  })

  it('does not attribute an untagged receipt-turn event to an ordinary turn', () => {
    const { state, events } = fixture()
    submitHermesPrompt(state, { agent: 'hermes', sessionId: 'stored-1' }, 'runtime-1', 'one')
    state.hasReceiptTurn = () => true
    event(state, 'message.delta', 'receipt output')
    expect(events.at(-1)).toMatchObject({
      binding: { sessionId: 'stored-1' },
      lifecycle: { state: 'interrupted' }
    })
    expect(events.some((item) => item.message?.role === 'assistant')).toBe(false)
    expect(state.turnIds.size).toBe(0)
  })

  it('rejects ordinary sends while a receipt turn owns the same session', () => {
    const { state } = fixture()
    state.hasReceiptTurn = (sessionId) => sessionId === 'stored-1'
    expect(() =>
      submitHermesPrompt(state, { agent: 'hermes', sessionId: 'stored-1' }, 'runtime-1', 'one')
    ).toThrow('active turn')
    expect(state.turnIds.size).toBe(0)
  })

  it('keeps explicitly tagged events isolated while two turns are active', () => {
    const { state, events } = fixture()
    submitHermesPrompt(state, { agent: 'hermes', sessionId: 'stored-1' }, 'runtime-1', 'one')
    submitHermesPrompt(state, { agent: 'hermes', sessionId: 'stored-2' }, 'runtime-2', 'two')
    event(state, 'message.complete', 'second', 'runtime-2')
    expect(state.turnIds.has('stored-1')).toBe(true)
    expect(state.turnIds.has('stored-2')).toBe(false)
    expect(events.at(-1)?.binding.sessionId).toBe('stored-2')
  })

  it('closes the working lifecycle on prompt rejection and permits a later retry', async () => {
    const { state, events } = fixture((raw) => {
      const id = requestId(raw)
      queueMicrotask(() =>
        handleFrame(state, JSON.stringify({ id, error: { message: 'rejected' } }))
      )
    })
    const binding = { agent: 'hermes' as const, sessionId: 'stored-1' }
    const first = submitHermesPrompt(state, binding, 'runtime-1', 'one')
    expect(events.at(-1)?.lifecycle?.state).toBe('working')
    await vi.waitFor(() => expect(state.turnIds.size).toBe(0))
    expect(events.at(-1)).toMatchObject({
      error: 'rejected',
      lifecycle: { state: 'interrupted', turnId: first.turnId }
    })
    expect(() => submitHermesPrompt(state, binding, 'runtime-1', 'retry')).not.toThrow()
  })

  it('ends an active turn when the Gateway connection closes', () => {
    const { state, events } = fixture()
    const first = submitHermesPrompt(
      state,
      { agent: 'hermes', sessionId: 'stored-1' },
      'runtime-1',
      'one'
    )
    rejectPending(state, new Error('Hermes gateway connection closed'))
    expect(events.at(-1)).toMatchObject({
      lifecycle: { state: 'interrupted', turnId: first.turnId },
      error: 'Hermes gateway connection closed'
    })
    expect(state.turnIds.size).toBe(0)
  })

  it('ends the turn if a Room send guard is revoked by the user-message event', () => {
    const { state, events } = fixture()
    let checks = 0
    expect(() =>
      submitHermesPrompt(state, { agent: 'hermes', sessionId: 'stored-1' }, 'runtime-1', 'one', {
        beforeSend: () => {
          if (++checks === 2) {
            throw new Error('grant revoked')
          }
        }
      })
    ).toThrow('grant revoked')
    expect(events.at(-1)).toMatchObject({
      error: 'grant revoked',
      lifecycle: { state: 'interrupted' }
    })
    expect(state.turnIds.size).toBe(0)
    expect(state.pending.size).toBe(0)
  })

  it('rejects overlapping sends to the same session without replacing its active turn', () => {
    const { state } = fixture()
    const binding = { agent: 'hermes' as const, sessionId: 'stored-1' }
    const first = submitHermesPrompt(state, binding, 'runtime-1', 'one')
    expect(() => submitHermesPrompt(state, binding, 'runtime-1', 'two')).toThrow('active turn')
    expect(state.turnIds.get('stored-1')).toBe(first.turnId)
  })
})
