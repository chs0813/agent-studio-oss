import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { appendClaudeTurn } from './claude-turn-append'
import { AcpSlashSteer } from './acp-slash-steer'
import type { AcpActivePrompt } from './acp-session-event-state'

const binding: NativeSessionBinding = { agent: 'claude', sessionId: 's', cwd: '/w' }

function claudeTurn(error?: Error) {
  const write = vi.fn((_chunk: string, callback: (error?: Error | null) => void) => {
    callback(error ?? null)
    return true
  })
  return {
    write,
    turn: {
      turnId: 'turn-1',
      aborted: false,
      requestOrigin: { owner: 'native_chat_queue' as const, requestId: 'r', attemptId: 'attempt' },
      child: { stdin: { writable: true, writableEnded: false, destroyed: false, write } }
    }
  }
}

describe('appendClaudeTurn', () => {
  it('writes one stream-json user message into the turn the queue attempt started', async () => {
    const { turn, write } = claudeTurn()
    await expect(
      appendClaudeTurn(turn, binding, 'more', { expectedAttemptId: 'attempt' })
    ).resolves.toBe(true)
    expect(JSON.parse(write.mock.calls[0]![0])).toMatchObject({
      type: 'user',
      message: { role: 'user' }
    })
  })

  it('refuses another turn, a closed stdin, or an aborted turn without writing', async () => {
    const { turn, write } = claudeTurn()
    await expect(
      appendClaudeTurn(turn, binding, 'x', { expectedAttemptId: 'other' })
    ).resolves.toBe(false)
    await expect(
      appendClaudeTurn(
        { ...turn, child: { stdin: { ...turn.child.stdin, writableEnded: true } } },
        binding,
        'x',
        { expectedAttemptId: 'attempt' }
      )
    ).resolves.toBe(false)
    await expect(
      appendClaudeTurn({ ...turn, aborted: true }, binding, 'x', { expectedTurnId: 'turn-1' })
    ).resolves.toBe(false)
    expect(write).not.toHaveBeenCalled()
  })

  it('reports a failed write as unverifiable, never as not sent', async () => {
    const { turn } = claudeTurn(new Error('EPIPE'))
    await expect(
      appendClaudeTurn(turn, binding, 'x', { expectedTurnId: 'turn-1' })
    ).rejects.toThrow('native_session_append_unverifiable')
  })
})

describe('AcpSlashSteer', () => {
  const active: AcpActivePrompt = {
    turnId: 'turn-1',
    requestOrigin: { owner: 'native_chat_queue', requestId: 'r', attemptId: 'attempt' },
    assistantText: '',
    aborted: false
  }
  const chunk = (text: string) => ({
    sessionId: 's',
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
  })

  it('accepts only Hermes’ own "queued for the active turn" answer and hides it', async () => {
    const steer = new AcpSlashSteer()
    const request = vi.fn(async () => {
      expect(steer.absorbs(chunk('⏩ Steer queued for the active turn: more'))).toBe(true)
      return { stopReason: 'end_turn' }
    })
    await expect(
      steer.steer('more', { expectedAttemptId: 'attempt' }, { active, live: true, request })
    ).resolves.toBe(true)
    expect(request).toHaveBeenCalledWith([{ type: 'text', text: '/steer more' }])
    expect(steer.absorbs(chunk('⏩ Steer queued'))).toBe(false)
  })

  it('treats any other answer as unverifiable and skips a turn it does not own', async () => {
    const steer = new AcpSlashSteer()
    const request = vi.fn(async () => {
      steer.absorbs(chunk('No active turn — queued for the next turn'))
      return {}
    })
    await expect(
      steer.steer('more', { expectedAttemptId: 'attempt' }, { active, live: true, request })
    ).rejects.toThrow('native_session_append_unverifiable')
    await expect(
      steer.steer('more', { expectedAttemptId: 'other' }, { active, live: true, request })
    ).resolves.toBe(false)
    await expect(
      steer.steer('more', { expectedTurnId: 'turn-1' }, { active, live: false, request })
    ).resolves.toBe(false)
    expect(request).toHaveBeenCalledTimes(1)
  })
})
