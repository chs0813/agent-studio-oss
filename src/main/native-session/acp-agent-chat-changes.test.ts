import { describe, expect, it } from 'vitest'
import { AcpStreamActivity } from './acp-stream-activity'
import { deriveAgentChatChanges } from '../../shared/agent-chat-changes'
import { normalizeNativeChatTaskList } from '../../shared/native-chat-task-list'
import type { NativeChatBlock, NativeChatMessage } from '../../shared/native-chat-types'

function message(id: string, blocks: NativeChatBlock[], timestamp = 1): NativeChatMessage {
  return { id, role: 'assistant', blocks, timestamp, source: 'transcript' }
}

function call(callId: string, name: string, input: unknown): NativeChatBlock {
  return { type: 'tool-call', callId, name, input, state: 'completed' }
}

describe('deriveAgentChatChanges', () => {
  it('sums Claude edits per file, newest file first, and skips failed calls', () => {
    const changes = deriveAgentChatChanges([
      message('m1', [
        call('a', 'Edit', { file_path: '/r/a.ts', old_string: 'x', new_string: 'y\nz' }),
        call('b', 'Write', { file_path: '/r/b.ts', content: 'one\ntwo\n' })
      ]),
      message('m2', [
        call('c', 'MultiEdit', {
          file_path: '/r/a.ts',
          edits: [{ old_string: 'p', new_string: 'q' }]
        }),
        call('d', 'Edit', { file_path: '/r/c.ts', old_string: 'x', new_string: 'y' }),
        { type: 'tool-result', callId: 'd', output: 'no match', isError: true }
      ])
    ])
    expect(changes).toEqual([
      { path: '/r/a.ts', added: 3, removed: 2, edits: 2, lastAt: 1 },
      { path: '/r/b.ts', added: 2, removed: 0, edits: 1, lastAt: 1 }
    ])
  })

  it('splits Codex patches into their files', () => {
    const patch = [
      '*** Begin Patch',
      '*** Update File: src/a.ts',
      '@@',
      '-old',
      '+new',
      '*** Add File: src/b.ts',
      '+hello',
      '*** End Patch'
    ].join('\n')
    expect(deriveAgentChatChanges([message('m', [call('p', 'apply_patch', { patch })])])).toEqual([
      { path: 'src/b.ts', added: 1, removed: 0, edits: 1, lastAt: 1 },
      { path: 'src/a.ts', added: 1, removed: 1, edits: 1, lastAt: 1 }
    ])
    const changes = [{ path: '/r/x.ts', diff: '@@ -1 +1 @@\n-a\n+b\n+c' }]
    expect(deriveAgentChatChanges([message('m', [call('q', 'apply_patch', { changes })])])).toEqual(
      [{ path: '/r/x.ts', added: 2, removed: 1, edits: 1, lastAt: 1 }]
    )
  })

  it('ignores reads and searches', () => {
    expect(
      deriveAgentChatChanges([
        message('m', [
          call('r', 'Read', { file_path: '/r/a.ts' }),
          call('g', 'Grep', { pattern: 'x', path: '/r' })
        ])
      ])
    ).toEqual([])
  })
})

describe('ACP plan and edit updates', () => {
  it('turns an ACP plan into the task list and an edit diff into a change', () => {
    const activity = new AcpStreamActivity()
    const plan = activity.receive(
      {
        update: {
          sessionUpdate: 'plan',
          entries: [
            { content: 'Read', status: 'completed', priority: 'high' },
            { content: 'Write', status: 'in_progress', priority: 'high' }
          ]
        }
      },
      'turn-1'
    )
    const planCall = plan?.blocks[0]
    expect(planCall?.type === 'tool-call' && planCall.name).toBe('TodoWrite')
    expect(
      planCall?.type === 'tool-call' && normalizeNativeChatTaskList(planCall.name, planCall.input)
    ).toEqual({
      tasks: [
        { content: 'Read', status: 'completed' },
        { content: 'Write', status: 'in_progress' }
      ]
    })
    const edit = activity.receive(
      {
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'e1',
          title: 'Editing a.ts',
          kind: 'edit',
          status: 'in_progress',
          content: [{ type: 'diff', path: '/r/a.ts', oldText: 'a', newText: 'b\nc' }]
        }
      },
      'turn-1'
    )
    const done = activity.receive(
      { update: { sessionUpdate: 'tool_call_update', toolCallId: 'e1', status: 'completed' } },
      'turn-1'
    )
    expect(edit && done && deriveAgentChatChanges([done])).toEqual([
      { path: '/r/a.ts', added: 2, removed: 1, edits: 1, lastAt: done?.timestamp }
    ])
  })
})
