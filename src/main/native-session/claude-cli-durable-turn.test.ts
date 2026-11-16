import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { verifyClaudeCliTurn } from './claude-cli-durable-turn'

const SESSION = '6973acc9-b507-4d85-9670-6194955ccf88'
const STARTED = Date.parse('2026-10-21T06:05:12.058Z')
const TURN = `native-turn:${SESSION}:${STARTED}`
const binding = { agent: 'claude' as const, sessionId: SESSION }
const prompt = '@Claude 请统计 Acceptance 顶层文件数量'

function transcript(entries: object[]): string {
  const path = join(mkdtempSync(join(tmpdir(), 'claude-turn-')), `${SESSION}.jsonl`)
  writeFileSync(path, entries.map((entry) => JSON.stringify(entry)).join('\n'))
  return path
}

const user = (at: string, text: string) => ({
  type: 'user',
  timestamp: at,
  message: { content: [{ type: 'text', text }] }
})
const assistant = (at: string, stop: string | null, parts: object[]) => ({
  type: 'assistant',
  timestamp: at,
  message: { stop_reason: stop, content: parts }
})
const toolTurn = [
  user('2026-10-21T06:05:14.878Z', prompt),
  assistant('2026-10-21T06:05:28.407Z', 'tool_use', [{ type: 'tool_use', name: 'Bash' }]),
  {
    type: 'user',
    timestamp: '2026-10-21T06:09:57.439Z',
    message: { content: [{ type: 'tool_result', content: 'files=5' }] }
  }
]

describe('verifyClaudeCliTurn', () => {
  it('proves a reply that ended the turn after tool calls and approvals', async () => {
    const path = transcript([
      ...toolTurn,
      assistant('2026-10-21T06:12:06.429Z', 'end_turn', [{ type: 'thinking' }]),
      assistant('2026-10-21T06:12:06.429Z', 'end_turn', [{ type: 'text', text: '5 个文件' }]),
      {
        type: 'user',
        timestamp: '2026-10-21T06:12:10.716Z',
        message: { content: '<command-name>/context</command-name>' }
      }
    ])
    await expect(verifyClaudeCliTurn(binding, TURN, prompt, path)).resolves.toEqual({
      reply: '5 个文件'
    })
  })

  it('does not prove a turn that is still running or was superseded', async () => {
    expect(await verifyClaudeCliTurn(binding, TURN, prompt, transcript(toolTurn))).toBeNull()
    const superseded = transcript([
      ...toolTurn,
      user('2026-10-21T06:11:00.000Z', 'next prompt'),
      assistant('2026-10-21T06:12:06.429Z', 'end_turn', [{ type: 'text', text: 'other' }])
    ])
    expect(await verifyClaudeCliTurn(binding, TURN, prompt, superseded)).toBeNull()
  })

  it('ignores the same text sent before this turn started and foreign turn ids', async () => {
    const earlier = transcript([
      user('2026-10-21T05:00:00.000Z', prompt),
      assistant('2026-10-21T05:00:10.000Z', 'end_turn', [{ type: 'text', text: 'old' }])
    ])
    expect(await verifyClaudeCliTurn(binding, TURN, prompt, earlier)).toBeNull()
    expect(
      await verifyClaudeCliTurn(binding, `native-turn:other:${STARTED}`, prompt, earlier)
    ).toBeNull()
    expect(
      await verifyClaudeCliTurn({ ...binding, agent: 'codex' }, TURN, prompt, earlier)
    ).toBeNull()
  })

  it('proves a turn the provider rejected as a terminal failure without its error text', async () => {
    const rejected = transcript([
      user('2026-10-21T06:05:14.878Z', prompt),
      {
        ...assistant('2026-10-21T06:05:15.501Z', 'stop_sequence', [
          { type: 'text', text: 'Failed to authenticate. API Error: 401 Invalid bearer token' }
        ]),
        isApiErrorMessage: true,
        error: 'authentication_failed'
      }
    ])
    expect(await verifyClaudeCliTurn(binding, TURN, prompt, rejected)).toEqual({
      reply: '',
      terminalFailure: true,
      errorCode: 'claude_authentication_failed'
    })
  })

  const rateLimit = () => ({
    ...assistant('2026-10-21T06:05:15.501Z', 'stop_sequence', [
      { type: 'text', text: "You've hit your limit" }
    ]),
    isApiErrorMessage: true,
    error: 'rate_limit'
  })

  it('marks a rate limit that arrives before any model output as not executed', async () => {
    const limited = transcript([
      user('2026-10-21T06:05:14.878Z', prompt),
      { type: 'attachment', timestamp: '2026-10-21T06:05:14.900Z' },
      { type: 'api-request', timestamp: '2026-10-21T06:05:15.000Z' },
      rateLimit()
    ])
    expect(await verifyClaudeCliTurn(binding, TURN, prompt, limited)).toEqual({
      reply: '',
      terminalFailure: true,
      errorCode: 'claude_rate_limit',
      notExecuted: true
    })
  })

  it('does not call a rate limit unexecuted once the model or a tool already produced output', async () => {
    const afterTool = transcript([...toolTurn, rateLimit()])
    expect(await verifyClaudeCliTurn(binding, TURN, prompt, afterTool)).toEqual({
      reply: '',
      terminalFailure: true,
      errorCode: 'claude_rate_limit'
    })
    const afterText = transcript([
      user('2026-10-21T06:05:14.878Z', prompt),
      assistant('2026-10-21T06:05:15.000Z', 'tool_use', [{ type: 'text', text: 'working' }]),
      rateLimit()
    ])
    expect(await verifyClaudeCliTurn(binding, TURN, prompt, afterText)).toEqual({
      reply: '',
      terminalFailure: true,
      errorCode: 'claude_rate_limit'
    })
  })
})

it('retains the original final transcript uuid for queue-owned private replies', async () => {
  const path = transcript([
    user('2026-10-21T06:05:13.000Z', prompt),
    {
      ...assistant('2026-10-21T06:05:14.000Z', 'end_turn', [{ type: 'text', text: 'exact reply' }]),
      uuid: 'original-final'
    }
  ])
  expect(await verifyClaudeCliTurn(binding, TURN, prompt, path)).toEqual({
    reply: 'exact reply',
    messageId: 'original-final'
  })
})

describe('verifyClaudeCliTurn with a provider message id', () => {
  const MSG = 'msg_011CgfjAJKvt84VpYWCV3VeT'
  const final = (id: string, text: string) => ({
    type: 'assistant',
    uuid: `uuid-${id}`,
    timestamp: '2026-10-21T06:12:06.429Z',
    message: { id, stop_reason: 'end_turn', content: [{ type: 'text', text }] }
  })

  it('proves the turn opened by the nearest prompt before that message', async () => {
    const path = transcript([
      user('2026-10-21T06:00:00.000Z', 'earlier prompt'),
      final('msg_earlier0000', 'earlier'),
      ...toolTurn,
      final(MSG, '已就绪')
    ])
    expect(await verifyClaudeCliTurn(binding, MSG, prompt, path)).toEqual({
      reply: '已就绪',
      messageId: `uuid-${MSG}`
    })
  })

  it('rejects a message whose turn was opened by another prompt', async () => {
    const path = transcript([
      ...toolTurn,
      user('2026-10-21T06:11:00.000Z', 'other'),
      final(MSG, 'x')
    ])
    expect(await verifyClaudeCliTurn(binding, MSG, prompt, path)).toBeNull()
    expect(await verifyClaudeCliTurn(binding, 'msg_missing0000', prompt, path)).toBeNull()
  })
})

it('keeps a provider-id turn open across CLI task notifications', async () => {
  const MSG = 'msg_011CgfjAJKvt84VpYWCV3VeX'
  const path = transcript([
    ...toolTurn,
    user('2026-10-21T06:10:00.000Z', '<task-notification> <task-id>b1</task-id>'),
    {
      type: 'assistant',
      uuid: 'final-uuid',
      timestamp: '2026-10-21T06:12:06.429Z',
      message: { id: MSG, stop_reason: 'end_turn', content: [{ type: 'text', text: '完成' }] }
    }
  ])
  expect(await verifyClaudeCliTurn(binding, MSG, prompt, path)).toEqual({
    reply: '完成',
    messageId: 'final-uuid'
  })
})
