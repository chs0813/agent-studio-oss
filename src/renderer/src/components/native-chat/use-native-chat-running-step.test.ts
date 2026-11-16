import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { nativeChatRunningTool } from './use-native-chat-running-step'

function row(id: string, role: NativeChatMessage['role'], blocks: NativeChatMessage['blocks']) {
  return { id, role, timestamp: 0, source: 'transcript', blocks } satisfies NativeChatMessage
}

it('names the newest tool call of the turn that has no result yet', () => {
  const messages = [
    row('old', 'user', [{ type: 'text', text: 'earlier' }]),
    row('old-call', 'assistant', [{ type: 'tool-call', name: 'Read', input: {}, callId: 'x' }]),
    row('prompt', 'user', [{ type: 'text', text: 'run it' }]),
    row('a', 'assistant', [{ type: 'tool-call', name: 'Grep', input: {}, callId: 'c1' }]),
    row('r', 'tool', [{ type: 'tool-result', output: 'ok', callId: 'c1' }]),
    row('b', 'assistant', [{ type: 'tool-call', name: 'Bash', input: {}, callId: 'c2' }])
  ]
  expect(nativeChatRunningTool(messages, 2)).toBe('Bash')
  expect(nativeChatRunningTool(messages.slice(0, 5), 2)).toBeNull()
  // A call before the running prompt never counts as the current step.
  expect(nativeChatRunningTool(messages.slice(0, 3), 2)).toBeNull()
})

it('trusts a provider-reported completed state without a result row', () => {
  const messages = [
    row('prompt', 'user', [{ type: 'text', text: 'go' }]),
    row('a', 'assistant', [{ type: 'tool-call', name: 'Bash', input: {}, state: 'completed' }])
  ]
  expect(nativeChatRunningTool(messages, 0)).toBeNull()
})
