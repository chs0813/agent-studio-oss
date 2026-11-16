import { describe, expect, it, vi } from 'vitest'
import { appendCodexTurn } from './codex-turn-append'

describe('non-interrupting Codex instructions', () => {
  it('uses only turn/steer with the expected active turn and stable message ID', async () => {
    const request = vi.fn(async () => ({ turnId: 'active' }))
    await expect(
      appendCodexTurn(
        { agent: 'codex', sessionId: 'thread' },
        '补充',
        { expectedTurnId: 'active', clientRequestId: 'note' },
        { activeTurnId: () => 'active', request }
      )
    ).resolves.toBe(true)
    expect(request).toHaveBeenCalledExactlyOnceWith('turn/steer', {
      threadId: 'thread',
      expectedTurnId: 'active',
      clientUserMessageId: 'note',
      input: [{ type: 'text', text: '补充', text_elements: [] }]
    })
  })
  it('does not submit to an ended or different turn', async () => {
    const request = vi.fn()
    expect(
      await appendCodexTurn(
        { agent: 'codex', sessionId: 'thread' },
        '补充',
        { expectedTurnId: 'old', clientRequestId: 'note' },
        { activeTurnId: () => 'new', request }
      )
    ).toBe(false)
    expect(request).not.toHaveBeenCalled()
  })
  it('keeps an uncertain acknowledgment uncertain rather than resending', async () => {
    await expect(
      appendCodexTurn(
        { agent: 'codex', sessionId: 'thread' },
        '补充',
        { expectedTurnId: 'active', clientRequestId: 'note' },
        {
          activeTurnId: () => 'active',
          request: async () => {
            throw new Error('connection_lost')
          }
        }
      )
    ).rejects.toThrow('connection_lost')
  })
})
