import { expect, it, vi } from 'vitest'
import { handleFrame, type HermesGatewayState } from './hermes-gateway-support'

it('routes explicit original-runtime receipts even without a session stream turn ID', () => {
  const acceptPersistedTurn = vi.fn()
  const state: HermesGatewayState = {
    socket: null,
    pending: new Map(),
    runtimeIds: new Map([['stored', 'runtime']]),
    turnIds: new Map(),
    hasReceiptTurn: () => true,
    acceptPersistedTurn,
    assistantText: new Map(),
    emit: vi.fn(),
    appendHistory: vi.fn(),
    requestTimeoutMs: 100
  }
  const payload = {
    status: 'complete',
    persisted_turn: {
      user_row_id: 1,
      final_assistant_row_id: 4,
      row_ids: [1, 2, 3, 4],
      complete: false
    }
  }
  const send = (type: string, session_id?: string) =>
    handleFrame(
      state,
      JSON.stringify({
        method: 'event',
        params: { type, session_id, payload }
      })
    )
  send('message.complete', 'other-runtime')
  send('message.complete')
  send('message.delta', 'runtime')
  expect(acceptPersistedTurn).not.toHaveBeenCalled()
  send('message.complete', 'runtime')
  expect(acceptPersistedTurn).toHaveBeenCalledExactlyOnceWith('stored', 'runtime', payload)
  state.hasReceiptTurn = () => false
  send('message.complete', 'runtime')
  expect(acceptPersistedTurn).toHaveBeenCalledTimes(1)
})
