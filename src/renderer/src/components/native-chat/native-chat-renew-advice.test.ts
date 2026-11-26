import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import {
  findHandoffReply,
  handoffPrompt,
  holdContinuation,
  renewAdviceDue,
  restoreContinuation,
  takeContinuation
} from './native-chat-renew-advice'

function message(id: string, role: NativeChatMessage['role'], text: string): NativeChatMessage {
  return { id, role, blocks: [{ type: 'text', text }], timestamp: null, source: 'transcript' }
}

describe('native chat renew advice', () => {
  it('is due after two compactions or a mostly full context', () => {
    expect(renewAdviceDue({ compactions: 1, occupancy: 50 })).toBe(false)
    expect(renewAdviceDue({ compactions: 2, occupancy: null })).toBe(true)
    expect(renewAdviceDue({ compactions: 0, occupancy: 80 })).toBe(true)
  })

  it('reads the reply to the latest handover request only', () => {
    expect(findHandoffReply([message('1', 'user', 'hi'), message('2', 'assistant', 'x')])).toBe(
      null
    )
    const messages = [
      message('1', 'user', handoffPrompt()),
      message('2', 'assistant', 'old'),
      message('3', 'user', handoffPrompt()),
      message('4', 'tool', 'ignored'),
      message('5', 'assistant', 'goal: A')
    ]
    expect(findHandoffReply(messages)).toBe('goal: A')
    expect(findHandoffReply(messages.slice(0, 3))).toBe(null)
  })

  it('finds a request sent behind a queued notice in the same turn', () => {
    const merged = `【私信状态｜dm-1】\n暂时无法确认对方是否收到这条私信。\n\n${handoffPrompt()}`
    const messages = [message('1', 'user', merged), message('2', 'assistant', 'goal: B')]
    expect(findHandoffReply(messages)).toBe('goal: B')
    expect(
      findHandoffReply([message('1', 'user', '谈谈【交接】的写法'), message('2', 'assistant', 'x')])
    ).toBe(null)
  })

  it('hands a held draft over once', () => {
    holdContinuation('tab', 'draft')
    expect(takeContinuation('tab')).toBe('draft')
    expect(takeContinuation('tab')).toBe(null)
    restoreContinuation('tab', 'draft')
    expect(takeContinuation('tab')).toBe('draft')
  })
})
