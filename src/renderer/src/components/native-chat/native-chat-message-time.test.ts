import { describe, expect, it } from 'vitest'
import { formatNativeChatMessageTime } from './native-chat-message-time'

describe('formatNativeChatMessageTime', () => {
  it('returns null when the provider did not supply a valid timestamp', () => {
    expect(formatNativeChatMessageTime(null)).toBeNull()
    expect(formatNativeChatMessageTime(Number.NaN)).toBeNull()
  })

  it('formats a real provider timestamp with hour and minute fields', () => {
    const formatted = formatNativeChatMessageTime(Date.UTC(2026, 7, 28, 6, 24), 'zh-CN')
    expect(formatted).toMatch(/\d{1,2}[:：]\d{2}/u)
  })
})
