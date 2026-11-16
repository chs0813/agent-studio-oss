import { expect, it } from 'vitest'
import { hermesPersistedTurnAddress } from './hermes-persisted-turn'

const persisted = { user_row_id: 11, final_assistant_row_id: 14, row_ids: [11, 12, 13, 14] }

it('accepts exact persisted final rows even when the SDK summary adds another user', () => {
  expect(
    hermesPersistedTurnAddress({
      status: 'complete',
      persisted_turn: { ...persisted, complete: false }
    })
  ).toEqual({ userRowId: 11, assistantRowId: 14 })
})

it.each([
  {},
  { status: 'interrupted', persisted_turn: persisted },
  { status: 'error', persisted_turn: persisted },
  { status: 'complete', persisted_turn: { ...persisted, final_assistant_row_id: undefined } },
  { status: 'complete', persisted_turn: { ...persisted, row_ids: [11, 14, 13] } },
  { status: 'complete', persisted_turn: { ...persisted, row_ids: [11, 11, 14] } },
  { status: 'complete', persisted_turn: { ...persisted, user_row_id: '11' } },
  { status: 'complete', persisted_turn: { ...persisted, user_row_id: 0 } }
])('does not promote unproven or nonterminal provider addresses: %j', (payload) => {
  expect(hermesPersistedTurnAddress(payload)).toBeNull()
})
