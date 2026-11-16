import { clearCodexTurnStream, codexStreamItem } from './codex-stream-items'
import { expect, it } from 'vitest'
import { AcpStreamActivity } from './acp-stream-activity'
import { ClaudeStreamItems } from './claude-stream-items'
import { codexNotificationEvent } from './codex-app-server-protocol'
import { hermesStreamActivity } from './hermes-stream-activity'

it('keeps sparse Claude content indices out of emitted blocks and assembles tool input deltas', () => {
  const stream = new ClaudeStreamItems()
  stream.receive({ event: { type: 'message_start', message: { id: 'sparse' } } }, 'turn')
  const first = stream.receive(
    {
      event: {
        type: 'content_block_start',
        index: 2,
        content_block: { type: 'tool_use', id: 'call', name: 'Read', input: {} }
      }
    },
    'turn'
  )
  expect(first?.blocks).toHaveLength(1)
  stream.receive(
    { event: { type: 'content_block_delta', index: 2, delta: { partial_json: '{"path":' } } },
    'turn'
  )
  const last = stream.receive(
    { event: { type: 'content_block_delta', index: 2, delta: { partial_json: '"a"}' } } },
    'turn'
  )
  expect(last?.blocks).toMatchObject([{ type: 'tool-call', callId: 'call', input: { path: 'a' } }])
})

it('preserves ACP thought and tool identities and separates assistant segments', () => {
  const activity = new AcpStreamActivity()
  expect(
    activity.receive(
      { update: { sessionUpdate: 'agent_thought_chunk', content: { text: 'Inspect' } } },
      'turn'
    )
  ).toMatchObject({ role: 'reasoning', blocks: [{ type: 'text', text: 'Inspect' }] })
  const start = activity.receive(
    {
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'one',
        title: 'Read',
        rawInput: { path: 'a' }
      }
    },
    'turn'
  )
  expect(activity.segment).toBe(1)
  const end = activity.receive(
    {
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'one',
        status: 'failed',
        content: [{ content: { text: 'Denied' } }]
      }
    },
    'turn'
  )
  expect(end?.id).toBe(start?.id)
  expect(end?.blocks).toMatchObject([
    { name: 'Read', input: { path: 'a' }, state: 'failed' },
    { output: 'Denied', isError: true }
  ])
  activity.reset()
  expect(activity.segment).toBe(0)
})

it('replaces Claude partial blocks with the native snapshot without losing tools or thinking', () => {
  const stream = new ClaudeStreamItems()
  stream.receive({ event: { type: 'message_start', message: { id: 'native' } } }, 'turn')
  stream.receive(
    {
      event: {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'thinking', thinking: '' }
      }
    },
    'turn'
  )
  expect(
    stream.receive(
      { event: { type: 'content_block_delta', index: 0, delta: { thinking: 'Check' } } },
      'turn'
    )
  ).toMatchObject({ id: 'native', blocks: [{ presentation: 'reasoning', text: 'Check' }] })
  const result = stream.receive(
    {
      type: 'assistant',
      message: {
        id: 'native',
        content: [
          { type: 'thinking', thinking: 'Check' },
          { type: 'tool_use', id: 'tool', name: 'Read', input: { path: 'a' } }
        ]
      }
    },
    'turn'
  )
  expect(result?.blocks).toHaveLength(2)
  expect(result?.blocks[1]).toMatchObject({ type: 'tool-call', name: 'Read' })
  expect(
    stream.receive(
      {
        type: 'user',
        uuid: 'result',
        message: { content: [{ type: 'tool_result', tool_use_id: 'tool', content: 'Done' }] }
      },
      'turn'
    )
  ).toMatchObject({ id: 'result', role: 'tool' })
})

it('keeps Codex commentary phase through deltas and authoritative completion', () => {
  const values = new Map<string, string>()
  const binding = { agent: 'codex', sessionId: 'session' } as const
  codexNotificationEvent(
    {
      method: 'item/started',
      params: {
        threadId: 'session',
        turnId: 'turn',
        item: { type: 'agentMessage', id: 'item', phase: 'commentary', text: '' }
      }
    },
    binding,
    'turn',
    values
  )
  expect(
    codexNotificationEvent(
      {
        method: 'item/agentMessage/delta',
        params: { turnId: 'turn', itemId: 'item', delta: 'Working' }
      },
      binding,
      'turn',
      values
    )?.message
  ).toMatchObject({ id: 'item', phase: 'commentary' })
  expect(
    codexNotificationEvent(
      {
        method: 'item/completed',
        params: {
          turnId: 'turn',
          item: { type: 'agentMessage', id: 'item', phase: 'commentary', text: 'Working.' }
        }
      },
      binding,
      'turn',
      values
    )?.message
  ).toMatchObject({ blocks: [{ text: 'Working.' }], phase: 'commentary' })
  expect(
    codexNotificationEvent(
      {
        method: 'item/completed',
        params: {
          turnId: 'turn',
          item: {
            type: 'commandExecution',
            id: 'tool',
            command: 'pwd',
            status: 'failed',
            aggregatedOutput: 'Denied'
          }
        }
      },
      binding,
      'turn',
      values
    )?.message
  ).toMatchObject({ role: 'tool', blocks: [{ state: 'failed' }, { isError: true }] })
})

it('accumulates Hermes reasoning and replaces native tool starts with completion', () => {
  const values = new Map<string, string>()
  hermesStreamActivity('reasoning.delta', { text: 'A' }, 'turn', values)
  expect(hermesStreamActivity('reasoning.delta', { text: 'B' }, 'turn', values)?.blocks).toEqual([
    { type: 'text', text: 'AB' }
  ])
  const start = hermesStreamActivity(
    'tool.start',
    { tool_id: 'one', name: 'terminal', args: { command: 'pwd' } },
    'turn',
    values
  )
  const end = hermesStreamActivity(
    'tool.complete',
    { tool_id: 'one', name: 'terminal', args: { command: 'pwd' }, result: 'directory' },
    'turn',
    values
  )
  expect(end?.id).toBe(start?.id)
  expect(end?.blocks).toMatchObject([{ state: 'completed' }, { output: 'directory' }])
  expect(hermesStreamActivity('tool.complete', { name: 'unknown' }, 'turn', values)).toBeNull()
})

it('retains nonzero native command failure and releases only the completed Codex turn cache', () => {
  const values = new Map([['other:turn:item', 'Keep other session']])
  const event = codexStreamItem(
    'item/completed',
    {
      item: {
        id: 'call',
        type: 'commandExecution',
        command: 'false',
        status: 'completed',
        exitCode: 1,
        aggregatedOutput: 'Failed'
      }
    },
    'owned',
    'turn',
    values
  )
  expect(event?.blocks).toMatchObject([{ state: 'failed' }, { isError: true }])
  clearCodexTurnStream(values, 'owned', 'turn')
  expect([...values]).toEqual([['other:turn:item', 'Keep other session']])
})
