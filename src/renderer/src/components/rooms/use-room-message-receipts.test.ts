import { describe, expect, it } from 'vitest'
import { underAskingReply } from './use-room-message-receipts'

describe('receipts of a member reply that @-asked others', () => {
  it('shows each request’s receipt, (pass) proof included, under the asking reply', () => {
    const merged = underAskingReply(
      {
        'op-1': [{ agentId: 'a', state: 'replied' }],
        'req-b': [{ agentId: 'b', state: 'passed', proof: { turnId: 't1', at: 'now' } }],
        'req-c': [{ agentId: 'c', state: 'replied' }]
      },
      new Map([
        ['req-b', 'reply-a'],
        ['req-c', 'reply-a']
      ])
    )
    expect(merged).toEqual({
      'op-1': [{ agentId: 'a', state: 'replied' }],
      'reply-a': [
        { agentId: 'b', state: 'passed', proof: { turnId: 't1', at: 'now' } },
        { agentId: 'c', state: 'replied' }
      ]
    })
  })
})
