import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { readN8nNativeOutputHistory } from './n8n-native-output-history'

const { transcript } = vi.hoisted(() => ({ transcript: vi.fn() }))
vi.mock('../native-chat/transcript-read-cache', () => ({
  readNativeChatTranscriptCached: transcript
}))

function fixture() {
  const resume = vi.fn(async () => ({ runtimeSessionId: 'session', messages: [] }))
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    resume,
    send: async () => ({ turnId: 'turn' }),
    abort: async () => {},
    onEvent: () => () => {},
    close: async () => {}
  }
  return { adapter, resume }
}

describe('n8n durable output reading', () => {
  it('rechecks the final identity retained by the original queue instead of the current session tail', async () => {
    const f = fixture()
    const verify = vi.fn(async () => ({ reply: 'budget-summary final', messageId: '9490' }))
    f.adapter.verifyDurableTurn = verify
    const binding = { agent: 'hermes', sessionId: 'original' }
    const turn = {
      turnId: 'hermes-receipt:original',
      text: 'whole film',
      finalMessageId: 'hermes-receipt:original:row:9490'
    }
    const result = await readN8nNativeOutputHistory(binding, new Map([['hermes', f.adapter]]), turn)
    expect(verify).toHaveBeenCalledWith(binding, turn.turnId, turn.text, turn.finalMessageId)
    expect(result.messages[0]?.id).toBe('9490')
    expect(f.resume).not.toHaveBeenCalled()
  })

  it('maps an exact Hermes durable receipt to its original task turn and native row', async () => {
    const f = fixture()
    const verify = vi.fn(async () => ({ reply: 'original final', messageId: '42' }))
    f.adapter.verifyDurableTurn = verify
    f.adapter.readHistory = vi.fn()
    const binding = { agent: 'hermes', sessionId: 'original', cwd: '/original' }
    const turn = { turnId: 'hermes-receipt:original', text: 'original task' }
    const output = await readN8nNativeOutputHistory(binding, new Map([['hermes', f.adapter]]), turn)
    expect(verify).toHaveBeenCalledWith(binding, turn.turnId, turn.text)
    expect(output.messages).toEqual([
      {
        id: '42',
        role: 'assistant',
        blocks: [{ type: 'text', text: 'original final' }],
        source: 'hook',
        timestamp: null,
        turnId: turn.turnId,
        phase: 'final_answer'
      }
    ])
    expect(f.adapter.readHistory).not.toHaveBeenCalled()
    expect(f.resume).not.toHaveBeenCalled()
  })

  it.each([null, { reply: 'unassociated final' }])(
    'does not substitute history when an exact Hermes receipt lacks native identity: %j',
    async (proof) => {
      const f = fixture()
      f.adapter.verifyDurableTurn = vi.fn(async () => proof)
      f.adapter.readHistory = vi.fn(async () => [])
      await expect(
        readN8nNativeOutputHistory(
          { agent: 'hermes', sessionId: 'original' },
          new Map([['hermes', f.adapter]]),
          { turnId: 'hermes-receipt:original', text: 'original task' }
        )
      ).rejects.toThrow('n8n_native_output_message_unverifiable')
      expect(f.adapter.readHistory).not.toHaveBeenCalled()
      expect(f.resume).not.toHaveBeenCalled()
    }
  )

  it('reads Hermes ACP session history instead of the gateway receipt store', async () => {
    const f = fixture()
    const final = {
      id: 'acp-final',
      role: 'assistant' as const,
      blocks: [{ type: 'text' as const, text: 'acp final' }],
      source: 'hook' as const,
      timestamp: null,
      turnId: 'hermes-acp:original',
      phase: 'final_answer' as const
    }
    const verify = vi.fn(async () => null)
    const readHistory = vi.fn(async () => [final])
    const acp: NativeSessionAdapter = {
      ...f.adapter,
      exactSessionTurn: true,
      verifyDurableTurn: verify,
      readHistory
    }
    const binding = { agent: 'hermes', sessionId: 'original' }
    const output = await readN8nNativeOutputHistory(binding, new Map([['hermes', acp]]), {
      turnId: 'hermes-acp:original',
      text: 'original task'
    })
    expect(verify).not.toHaveBeenCalled()
    expect(readHistory).toHaveBeenCalledWith(binding, 300)
    expect(output).toEqual({ messages: [final], artifactRefs: [] })
  })

  it.each(['hermes', 'openclaw'])(
    'never starts %s recovery when history is unavailable or rejected',
    async (agent) => {
      const f = fixture()
      const binding = { agent, sessionId: 'session', cwd: '/original' }
      const adapters = new Map([[agent, f.adapter]])
      await expect(readN8nNativeOutputHistory(binding, adapters)).rejects.toThrow(
        'history_unavailable'
      )
      f.adapter.readHistory = vi.fn().mockRejectedValue(new Error('history identity rejected'))
      await expect(readN8nNativeOutputHistory(binding, adapters)).rejects.toThrow(
        'history identity rejected'
      )
      expect(f.resume).not.toHaveBeenCalled()
    }
  )

  it.each(['claude', 'codex', 'grok'])(
    'uses the existing %s transcript cache without execution recovery',
    async (agent) => {
      const f = fixture()
      transcript.mockResolvedValue({ messages: [] })
      await expect(
        readN8nNativeOutputHistory(
          { agent, sessionId: 'session', transcriptPath: null },
          new Map([[agent, f.adapter]])
        )
      ).resolves.toEqual({ messages: [], artifactRefs: [] })
      expect(transcript).toHaveBeenLastCalledWith(agent, 'session', undefined)
      expect(f.resume).not.toHaveBeenCalled()
    }
  )

  it('refuses an unregistered system rather than treating it as a local transcript', async () => {
    await expect(
      readN8nNativeOutputHistory({ agent: 'opencode', sessionId: 'session' }, new Map())
    ).rejects.toThrow('adapter_unavailable')
  })
})
