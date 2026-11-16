import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { markResolvedToolCalls } from './native-chat-resolved-tool-calls'
import { selectActiveToolCall } from '../../../../shared/native-chat-tool-activity'

function call(id: string): NativeChatMessage {
  return {
    id: `call-${id}`,
    role: 'assistant',
    timestamp: 1,
    source: 'transcript',
    blocks: [{ type: 'tool-call', name: 'Bash', input: { command: id }, callId: id }]
  }
}

function result(id: string): NativeChatMessage {
  return {
    id: `result-${id}`,
    role: 'tool',
    timestamp: 2,
    source: 'transcript',
    blocks: [{ type: 'tool-result', output: 'ok', callId: id }]
  }
}

describe('markResolvedToolCalls', () => {
  it('leaves only the call without a result reading as running', () => {
    const messages = markResolvedToolCalls([
      call('a'),
      result('a'),
      call('b'),
      result('b'),
      call('c')
    ])
    const active = messages.map((message) =>
      selectActiveToolCall(message.blocks, { activeTurnIsWorking: true })
    )
    expect(active.map((value) => value?.callId ?? null)).toEqual([null, null, null, null, 'c'])
  })

  it('does not touch messages with nothing to resolve', () => {
    const input = [call('a'), call('b')]
    const output = markResolvedToolCalls(input)
    expect(output[0]).toBe(input[0])
    expect(output[1]).toBe(input[1])
  })

  it('keeps a call that already has a provider state', () => {
    const running: NativeChatMessage = {
      ...call('a'),
      blocks: [{ type: 'tool-call', name: 'Bash', input: {}, callId: 'a', state: 'running' }]
    }
    const [out] = markResolvedToolCalls([running, result('a')])
    expect(out).toBe(running)
  })
})
