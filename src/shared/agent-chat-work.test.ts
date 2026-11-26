import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from './native-chat-types'
import { deriveAgentChatWork } from './agent-chat-work'

const message = (
  id: string,
  blocks: NativeChatMessage['blocks'],
  timestamp = 1
): NativeChatMessage => ({
  id,
  role: 'assistant',
  blocks,
  timestamp,
  source: 'hook'
})

describe('agent chat work', () => {
  it('tracks sub-agents until their result and background commands as started', () => {
    const work = deriveAgentChatWork([
      message('m1', [
        { type: 'tool-call', name: 'Task', callId: 't1', input: { description: 'Write tests' } },
        { type: 'tool-call', name: 'Agent', callId: 't2', input: { subagent_type: 'reviewer' } },
        {
          type: 'tool-call',
          name: 'Bash',
          callId: 'b1',
          input: { command: 'pnpm tc', run_in_background: true }
        },
        { type: 'tool-call', name: 'Bash', callId: 'b2', input: { command: 'ls' } }
      ]),
      message('m2', [
        { type: 'tool-result', callId: 't1', output: 'done' },
        { type: 'tool-result', callId: 'b1', output: 'started' }
      ])
    ])
    expect(work.map(({ id, kind, title, state }) => ({ id, kind, title, state }))).toEqual([
      { id: 't2', kind: 'subagent', title: 'reviewer', state: 'running' },
      { id: 'b1', kind: 'command', title: 'pnpm tc', state: 'started' },
      { id: 't1', kind: 'subagent', title: 'Write tests', state: 'completed' }
    ])
  })

  it('marks a failed sub-agent and ignores ordinary tools', () => {
    const work = deriveAgentChatWork([
      message('m1', [
        { type: 'tool-call', name: 'Task', callId: 't1', input: { prompt: 'x' } },
        { type: 'tool-call', name: 'Read', callId: 'r1', input: { path: 'a' } }
      ]),
      message('m2', [{ type: 'tool-result', callId: 't1', output: 'boom', isError: true }])
    ])
    expect(work).toEqual([
      { id: 't1', kind: 'subagent', title: 'x', state: 'failed', startedAt: 1 }
    ])
  })

  it('ends background work at the CLI task notification', () => {
    const notice = (callId: string, status: string) => ({
      type: 'text' as const,
      text: `<task-notification>\n<task-id>x</task-id>\n<tool-use-id>${callId}</tool-use-id>\n<status>${status}</status>\n</task-notification>`
    })
    const work = deriveAgentChatWork([
      message('m1', [
        { type: 'tool-call', name: 'Agent', callId: 'a1', input: { description: 'research' } },
        { type: 'tool-call', name: 'Agent', callId: 'a2', input: { description: 'review' } },
        {
          type: 'tool-call',
          name: 'Bash',
          callId: 'b1',
          input: { command: 'build', run_in_background: true }
        }
      ]),
      message('m2', [
        { type: 'tool-result', callId: 'a1', output: 'Async agent launched successfully.' },
        { type: 'tool-result', callId: 'a2', output: 'Async agent launched successfully.' },
        { type: 'tool-result', callId: 'b1', output: 'Command running in background' }
      ]),
      message('m3', [notice('a1', 'completed'), notice('b1', 'killed')])
    ])
    expect(Object.fromEntries(work.map((item) => [item.id, item.state]))).toEqual({
      a1: 'completed',
      a2: 'running',
      b1: 'failed'
    })
  })

  it('shows an ACP call that outlived its turn as a running background command', () => {
    const now = 10 * 60_000
    const row = (
      id: string,
      turnId: string,
      blocks: NativeChatMessage['blocks'],
      role: NativeChatMessage['role'] = 'tool'
    ): NativeChatMessage => ({ id, role, blocks, timestamp: now - 1000, source: 'hook', turnId })
    const call = (callId: string, state: 'running' | 'completed') => ({
      type: 'tool-call' as const,
      callId,
      name: 'Run web check',
      input: { command: 'node check.mjs' },
      state
    })
    const work = deriveAgentChatWork(
      [
        row('t1:tool:bg', 't1', [call('bg', 'running')]),
        row('t1:tool:done', 't1', [call('done', 'running')]),
        row('t1:tool:done2', 't1', [call('done', 'completed')]),
        row('t1:assistant', 't1', [{ type: 'text', text: 'waiting for task-4070' }], 'assistant'),
        row('t2:tool:live', 't2', [call('live', 'running')])
      ],
      now
    )
    expect(work.map(({ id, kind, title, state }) => ({ id, kind, title, state }))).toEqual([
      { id: 'bg', kind: 'command', title: 'node check.mjs', state: 'running' }
    ])
    // A call finished in a later continuation turn is no longer running.
    expect(
      deriveAgentChatWork(
        [
          row('t1:tool:bg', 't1', [call('bg', 'running')]),
          row('t1:assistant', 't1', [{ type: 'text', text: 'waiting' }], 'assistant'),
          row('t1:continued:1:tool:bg', 't1:continued:1', [call('bg', 'completed')])
        ],
        now
      )
    ).toEqual([])
  })
})
