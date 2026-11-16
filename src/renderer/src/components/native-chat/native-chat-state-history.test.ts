import { describe, expect, it } from 'vitest'
import { resolveNativeChatStateHistory } from './native-chat-state-history'

describe('resolveNativeChatStateHistory', () => {
  it('reuses one empty snapshot while status history is not hydrated', () => {
    expect(resolveNativeChatStateHistory(undefined)).toBe(resolveNativeChatStateHistory(undefined))
  })

  it('preserves a hydrated history reference', () => {
    const history = [{ state: 'working' }]

    expect(resolveNativeChatStateHistory(history)).toBe(history)
  })
})
