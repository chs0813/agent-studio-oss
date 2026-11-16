import { expect, it, vi } from 'vitest'
import { completeHermesStream, publishHermesInterim } from './hermes-stream-activity'
import { parseHermesResumeResponse } from './hermes-resume-response'
import { HermesServerApprovals } from './hermes-server-approvals'
import type { HermesGatewayState } from './hermes-gateway-support'
import { interruptHermesTurn } from './hermes-turn-ownership'

it.each(['complete', 'interrupted', 'error'])(
  'preserves native %s and separates interim commentary from the final message',
  (status) => {
    const state: HermesGatewayState = {
      socket: null,
      pending: new Map(),
      runtimeIds: new Map([['stored', 'runtime']]),
      turnIds: new Map([['stored', 'turn']]),
      assistantText: new Map([['stored', 'Checking']]),
      hasReceiptTurn: () => false,
      emit: vi.fn(),
      appendHistory: vi.fn(),
      requestTimeoutMs: 1000
    }
    const binding = { agent: 'hermes', sessionId: 'stored' } as const
    publishHermesInterim(state, binding, 'turn', 'Checking')
    completeHermesStream(state, binding, 'turn', { status, text: 'Answer', error: 'Native failed' })
    expect(state.appendHistory).toHaveBeenNthCalledWith(
      1,
      binding,
      expect.objectContaining({ id: 'turn:assistant', phase: 'commentary' })
    )
    expect(state.emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: expect.objectContaining({
          id: 'turn:assistant:1',
          phase: status === 'complete' ? 'final_answer' : undefined
        }),
        lifecycle: expect.objectContaining({
          state: status === 'complete' ? 'completed' : 'interrupted'
        })
      })
    )
    expect(state.turnIds.size).toBe(0)
    expect(state.assistantText.size).toBe(0)
  }
)

it('recovers the native open server requests from session.resume after binding the runtime identity', () => {
  const frame = {
    id: 'srq',
    method: 'approval',
    params: { session_id: 'runtime', request_id: 'queue', choices: ['once', 'deny'] }
  }
  const resumed = parseHermesResumeResponse({ session_id: 'runtime', open_requests: [frame] })
  const approvals = new HermesServerApprovals(vi.fn(), vi.fn())
  for (const item of resumed.openRequests) {
    approvals.receive(item, new Map([['stored', resumed.runtimeSessionId]]))
  }
  expect(approvals.list({ agent: 'hermes', sessionId: 'stored' })).toMatchObject([{ id: 'queue' }])
})

it('releases interrupted turn streaming state without clearing another session', () => {
  const state: HermesGatewayState = {
    socket: null,
    pending: new Map(),
    runtimeIds: new Map(),
    turnIds: new Map([['stored', 'turn']]),
    assistantText: new Map([
      ['stored', 'Partial'],
      ['turn:reasoning', 'Thinking'],
      ['turn:segment', '2'],
      ['other', 'Keep']
    ]),
    hasReceiptTurn: () => false,
    emit: vi.fn(),
    appendHistory: vi.fn(),
    requestTimeoutMs: 1000
  }
  interruptHermesTurn(state, 'stored', 'turn', 'Disconnected')
  expect([...state.assistantText]).toEqual([['other', 'Keep']])
  expect(state.emit).toHaveBeenCalledWith(
    expect.objectContaining({ lifecycle: expect.objectContaining({ state: 'interrupted' }) })
  )
})
