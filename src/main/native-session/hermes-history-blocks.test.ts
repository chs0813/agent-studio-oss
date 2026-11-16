import { expect, it } from 'vitest'
import { historyMessages } from './hermes-history-messages'

it('recovers native tool calls, results and displayable reasoning from durable Hermes history', () => {
  const messages = historyMessages({ agent: 'hermes', sessionId: 'session' }, [
    { id: 'user', role: 'user', content: 'Read a' },
    {
      id: 'work',
      role: 'assistant',
      reasoning_content: 'Inspect',
      tool_calls: [{ id: 'call', function: { name: 'read_file', arguments: '{"path":"a"}' } }]
    },
    { id: 'result', role: 'tool', tool_call_id: 'call', name: 'read_file', content: 'Contents' },
    { id: 'answer', role: 'assistant', content: 'Done' }
  ])
  expect(messages).toHaveLength(4)
  expect(messages[1]?.blocks).toMatchObject([
    { type: 'text', presentation: 'reasoning', text: 'Inspect' },
    { type: 'tool-call', callId: 'call', input: { path: 'a' } }
  ])
  expect(messages[2]).toMatchObject({
    role: 'tool',
    blocks: [
      { callId: 'call', state: 'completed' },
      { type: 'tool-result', output: 'Contents' }
    ]
  })
})
