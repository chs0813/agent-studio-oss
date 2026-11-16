import { describe, expect, it } from 'vitest'
import type { NativeChatBlock, NativeChatMessage } from '../../../../shared/native-chat-types'
import { nativeChatTaskListState } from './native-chat-task-list-state'

function message(id: string, blocks: NativeChatBlock[]): NativeChatMessage {
  return { id, role: 'assistant', timestamp: 1, source: 'transcript', blocks }
}
function call(content: string, status = 'pending'): NativeChatBlock {
  return { type: 'tool-call', name: 'TodoWrite', input: { todos: [{ content, status }] } }
}

describe('nativeChatTaskListState', () => {
  it('projects one latest snapshot, preserves prose and leaves source messages unchanged', () => {
    const first = message('first', [call('Read')])
    const last = message('last', [
      { type: 'text', text: 'Here is the result' },
      call('Read', 'completed'),
      { type: 'tool-result', output: 'Updated todos' }
    ])
    const result = nativeChatTaskListState([first, last])
    expect(result.list?.tasks).toEqual([{ content: 'Read', status: 'completed' }])
    expect(result.messages[0]).toBe(first)
    expect(result.messages[1]).toBe(last)
    expect(first.blocks).toHaveLength(1)
    expect(last.blocks).toHaveLength(3)
    expect(nativeChatTaskListState([first, last]).messages[1]).toBe(result.messages[1])
  })

  it('preserves latest state across user follow-ups and clears it on an explicit empty list', () => {
    const first = message('first', [call('Read')])
    const user = { ...message('user', [{ type: 'text', text: 'Continue' }]), role: 'user' as const }
    const empty = message('empty', [{ type: 'tool-call', name: 'TodoWrite', input: { todos: [] } }])
    expect(nativeChatTaskListState([first, user]).list?.tasks).toHaveLength(1)
    expect(nativeChatTaskListState([first, user, empty]).list?.tasks).toEqual([])
    expect(nativeChatTaskListState([]).list).toBeNull()
  })

  it('does not replace valid state with malformed or failed calls, and retains their diagnostics', () => {
    const first = message('first', [call('Read')])
    const malformed = message('malformed', [
      { type: 'tool-call', name: 'TodoWrite', input: '{' },
      { type: 'tool-result', output: 'Invalid arguments', isError: true }
    ])
    const failed = message('failed', [
      call('Wrong', 'completed'),
      { type: 'tool-result', output: 'Update rejected', isError: true }
    ])
    const failedCall = message('failed-call', [
      { type: 'tool-call', name: 'TodoWrite', state: 'failed', input: { todos: [] } }
    ])
    const result = nativeChatTaskListState([first, malformed, failed, failedCall])
    expect(result.list?.tasks[0].content).toBe('Read')
    expect(result.messages.slice(1)).toEqual([malformed, failed, failedCall])
  })

  it('retains task history and unrelated errors while selecting the paired snapshot', () => {
    const tasks: NativeChatBlock = call('Read')
    const shell: NativeChatBlock = {
      type: 'tool-call',
      name: 'shell',
      input: {}
    }
    const error: NativeChatBlock = {
      type: 'tool-result',
      output: 'Failed',
      isError: true
    }
    const success: NativeChatBlock = { type: 'tool-result', output: 'Updated' }
    const result = nativeChatTaskListState([message('mixed', [tasks, success, shell, error])])
    expect(result.list?.tasks[0].content).toBe('Read')
    expect(result.messages[0].blocks).toEqual([tasks, success, shell, error])
  })

  it('reads Hermes todo progress from the full list in its result, even after a merge', () => {
    const plan: NativeChatMessage = {
      id: 'hermes-plan',
      role: 'tool',
      timestamp: 1,
      source: 'hook',
      blocks: [
        {
          type: 'tool-call',
          callId: 't1',
          name: 'todo',
          input: { todos: [{ id: '1', content: 'Read', status: 'pending' }] },
          state: 'completed'
        },
        {
          type: 'tool-result',
          callId: 't1',
          output: JSON.stringify({
            todos: [
              { id: '1', content: 'Read', status: 'pending' },
              { id: '2', content: 'Fix', status: 'pending' }
            ]
          })
        }
      ]
    }
    const merge: NativeChatMessage = {
      ...plan,
      id: 'hermes-merge',
      blocks: [
        {
          type: 'tool-call',
          callId: 't2',
          name: 'todo',
          input: { todos: [{ id: '1', status: 'completed' }], merge: true },
          state: 'completed'
        },
        {
          type: 'tool-result',
          callId: 't2',
          output: JSON.stringify({
            todos: [
              { id: '1', content: 'Read', status: 'completed' },
              { id: '2', content: 'Fix', status: 'in_progress' },
              { id: '3', content: 'Dropped', status: 'cancelled' }
            ],
            summary: { total: 3 }
          })
        }
      ]
    }
    expect(nativeChatTaskListState([plan, merge]).list?.tasks).toEqual([
      { content: 'Read', status: 'completed' },
      { content: 'Fix', status: 'in_progress' }
    ])
  })

  it('uses a Hermes non-merge todo input when no result has arrived', () => {
    const pending = message('hermes-call', [
      {
        type: 'tool-call',
        name: 'todo',
        input: JSON.stringify({ todos: [{ id: '1', content: 'Plan', status: 'in_progress' }] })
      }
    ])
    expect(nativeChatTaskListState([pending]).list?.tasks).toEqual([
      { content: 'Plan', status: 'in_progress' }
    ])
    const partial = message('hermes-merge-call', [
      { type: 'tool-call', name: 'todo', input: { todos: [{ id: '1' }], merge: true } }
    ])
    expect(nativeChatTaskListState([partial]).list).toBeNull()
  })
})
