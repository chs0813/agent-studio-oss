import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readNativeChatTranscript } from './transcript-reader'
import {
  nativeChatLineDecoderForAgent,
  readNativeChatTranscriptTail,
  readNativeChatTranscriptTailFile
} from './transcript-tail-reader'

let tempRoots: string[] = []

afterEach(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })))
  tempRoots = []
})

function jsonLines(records: unknown[]): string {
  return records.map((record) => JSON.stringify(record)).join('\n')
}

async function writeFixture(prefix: string, records: unknown[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  tempRoots.push(root)
  const filePath = join(root, 'transcript.jsonl')
  await writeFile(filePath, jsonLines(records))
  return filePath
}

describe('readNativeChatTranscript (claude)', () => {
  it('renders Hermes JSON snapshots as native chat messages', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-hermes-'))
    tempRoots.push(root)
    const filePath = join(root, 'session_hermes-1.json')
    await writeFile(
      filePath,
      JSON.stringify({
        session_id: 'hermes-1',
        messages: [
          { role: 'user', content: 'hello' },
          { role: 'assistant', content: [{ type: 'text', text: 'hi from Hermes' }] }
        ]
      })
    )

    await expect(
      readNativeChatTranscript('hermes', 'hermes-1', { filePath })
    ).resolves.toMatchObject({
      messages: [
        { role: 'user', blocks: [{ type: 'text', text: 'hello' }] },
        { role: 'assistant', blocks: [{ type: 'text', text: 'hi from Hermes' }] }
      ]
    })
  })

  it('decodes OpenClaude with the Claude transcript format', async () => {
    const filePath = await writeFixture('orca-native-chat-openclaude-', [
      {
        type: 'assistant',
        uuid: 'openclaude-assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'hello' }] }
      }
    ])

    await expect(
      readNativeChatTranscript('openclaude', 'session', { filePath })
    ).resolves.toMatchObject({ messages: [{ id: 'openclaude-assistant' }] })
  })

  it('returns ordered user/assistant/tool messages with no 5-message cap', async () => {
    const records: unknown[] = []
    // 4 user/assistant turns = 8 messages, well past the AI-Vault preview cap.
    for (let turn = 0; turn < 4; turn++) {
      records.push({
        type: 'user',
        uuid: `u-${turn}`,
        timestamp: `2026-06-01T10:0${turn}:00.000Z`,
        message: { role: 'user', content: `Prompt **${turn}**` }
      })
      records.push({
        type: 'assistant',
        uuid: `a-${turn}`,
        timestamp: `2026-06-01T10:0${turn}:30.000Z`,
        message: { role: 'assistant', content: [{ type: 'text', text: `Reply _${turn}_` }] }
      })
    }
    // A tool_use then a tool_result (carried on a user record).
    records.push({
      type: 'assistant',
      uuid: 'a-tool',
      timestamp: '2026-06-01T10:05:00.000Z',
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'tool-call-1', name: 'Bash', input: { command: 'ls' } }]
      }
    })
    records.push({
      type: 'user',
      uuid: 'u-toolresult',
      timestamp: '2026-06-01T10:05:01.000Z',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', content: 'file-a\nfile-b', is_error: false }]
      }
    })

    const filePath = await writeFixture('orca-native-chat-claude-', records)
    const result = await readNativeChatTranscript('claude', 'sess', { filePath })
    expect('messages' in result).toBe(true)
    if (!('messages' in result)) {
      return
    }

    expect(result.messages.length).toBe(10)
    expect(result.messages.length).toBeGreaterThan(5)
    expect(result.messages[0]).toMatchObject({ role: 'user', source: 'transcript' })
    // Markdown text preserved verbatim.
    expect(result.messages[0].blocks[0]).toEqual({ type: 'text', text: 'Prompt **0**' })
    expect(result.messages[1].blocks[0]).toEqual({ type: 'text', text: 'Reply _0_' })

    const toolCall = result.messages.find((m) => m.blocks[0]?.type === 'tool-call')
    expect(toolCall?.blocks[0]).toEqual({
      type: 'tool-call',
      name: 'Bash',
      input: { command: 'ls' },
      callId: 'tool-call-1'
    })

    const toolResult = result.messages.at(-1)
    expect(toolResult?.role).toBe('tool')
    expect(toolResult?.blocks[0]).toEqual({ type: 'tool-result', output: 'file-a\nfile-b' })
  })

  it('uses Claude provider message ids so live stream rows reconcile with the transcript', async () => {
    const filePath = await writeFixture('orca-native-chat-claude-provider-id-', [
      {
        type: 'assistant',
        uuid: 'claude-row-uuid',
        message: {
          id: 'provider-message-1',
          role: 'assistant',
          content: [{ type: 'text', text: 'READY' }]
        }
      }
    ])

    const result = await readNativeChatTranscript('claude', 'sess', { filePath })
    expect(result).toMatchObject({ messages: [{ id: 'provider-message-1' }] })
  })

  it('drops structurally marked injected user turns but keeps their tool results', async () => {
    const filePath = await writeFixture('orca-native-chat-claude-meta-', [
      {
        type: 'user',
        uuid: 'u-real',
        timestamp: '2026-06-01T10:00:00.000Z',
        message: { role: 'user', content: 'fix the login bug' }
      },
      {
        type: 'user',
        uuid: 'u-meta',
        isMeta: true,
        timestamp: '2026-06-01T10:00:01.000Z',
        message: {
          role: 'user',
          content: 'Another Claude session sent a message:\n<agent-message from="reviewer">hi'
        }
      },
      {
        type: 'user',
        uuid: 'u-compact',
        isCompactSummary: true,
        timestamp: '2026-06-01T10:00:02.000Z',
        message: {
          role: 'user',
          content: 'This session is being continued from a previous conversation.'
        }
      },
      {
        type: 'user',
        uuid: 'u-meta-toolresult',
        isMeta: true,
        timestamp: '2026-06-01T10:00:03.000Z',
        message: {
          role: 'user',
          content: [{ type: 'tool_result', content: 'ok', is_error: false }]
        }
      },
      {
        type: 'user',
        uuid: 'u-meta-mixed',
        isMeta: true,
        timestamp: '2026-06-01T10:00:04.000Z',
        message: {
          role: 'user',
          content: [
            { type: 'text', text: '<system-reminder>hidden machinery' },
            { type: 'tool_result', content: 'mixed result', is_error: false }
          ]
        }
      }
    ])
    const result = await readNativeChatTranscript('claude', 'sess', { filePath })
    if (!('messages' in result)) {
      throw new Error('expected messages')
    }
    // The compact summary is a system block now. It used to be grouped with
    // injected user turns and dropped, which hid the post-compaction record.
    expect(result.messages.map((m) => m.id)).toEqual([
      'u-real',
      'u-compact',
      'u-meta-toolresult',
      'u-meta-mixed'
    ])
    expect(result.messages[1]).toMatchObject({
      role: 'system',
      blocks: [
        {
          type: 'text',
          presentation: 'compact-summary',
          text: 'This session is being continued from a previous conversation.'
        }
      ]
    })
    expect(result.messages[2].role).toBe('tool')
    expect(result.messages[3]).toMatchObject({
      role: 'tool',
      blocks: [{ type: 'tool-result', output: 'mixed result' }]
    })
  })

  it('marks thinking-only assistant content as a reasoning surface', async () => {
    const filePath = await writeFixture('orca-native-chat-claude-think-', [
      {
        type: 'assistant',
        uuid: 'a-think',
        timestamp: '2026-06-01T10:00:00.000Z',
        message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'pondering' }] }
      }
    ])
    const result = await readNativeChatTranscript('claude', 'sess', { filePath })
    if (!('messages' in result)) {
      throw new Error('expected messages')
    }
    expect(result.messages[0].blocks[0]).toEqual({
      type: 'text',
      text: 'pondering',
      presentation: 'reasoning'
    })
  })
})

describe('readNativeChatTranscript (codex)', () => {
  it('maps tool calls and results to tool-call/tool-result blocks', async () => {
    const filePath = await writeFixture('orca-native-chat-codex-', [
      {
        type: 'session_meta',
        timestamp: '2026-06-01T10:00:00.000Z',
        payload: { id: 'codex-sess', cwd: '/repo' }
      },
      {
        type: 'response_item',
        timestamp: '2026-06-01T10:00:01.000Z',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'text', text: 'Run the build' }]
        }
      },
      {
        type: 'response_item',
        timestamp: '2026-06-01T10:00:02.000Z',
        payload: { type: 'reasoning', summary: [{ type: 'summary_text', text: 'I will run it' }] }
      },
      {
        type: 'response_item',
        timestamp: '2026-06-01T10:00:03.000Z',
        payload: {
          type: 'function_call',
          name: 'shell',
          arguments: '{"command":["bash","-lc","make"]}'
        }
      },
      {
        type: 'response_item',
        timestamp: '2026-06-01T10:00:04.000Z',
        payload: {
          type: 'function_call_output',
          output: { content: 'build ok', success: true }
        }
      },
      {
        type: 'response_item',
        timestamp: '2026-06-01T10:00:05.000Z',
        payload: { type: 'message', role: 'assistant', content: [{ type: 'text', text: 'Done.' }] }
      }
    ])

    const result = await readNativeChatTranscript('codex', 'codex-sess', { filePath })
    if (!('messages' in result)) {
      throw new Error(`expected messages, got error`)
    }

    const roles = result.messages.map((m) => m.role)
    expect(roles).toEqual(['user', 'reasoning', 'assistant', 'tool', 'assistant'])

    const call = result.messages.find((m) => m.blocks[0]?.type === 'tool-call')
    expect(call?.blocks[0]).toEqual({
      type: 'tool-call',
      name: 'shell',
      input: '{"command":["bash","-lc","make"]}'
    })

    const toolResult = result.messages.find((m) => m.blocks[0]?.type === 'tool-result')
    expect(toolResult?.blocks[0]).toEqual({ type: 'tool-result', output: 'build ok' })

    const reasoning = result.messages.find((m) => m.role === 'reasoning')
    expect(reasoning?.blocks[0]).toEqual({ type: 'text', text: 'I will run it' })
  })
})

describe('readNativeChatTranscript (grok)', () => {
  it('enriches durable user and assistant rows with timestamps from ACP updates', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-grok-time-'))
    tempRoots.push(root)
    const filePath = join(root, 'chat_history.jsonl')
    await writeFile(
      filePath,
      jsonLines([
        {
          type: 'user',
          content: [{ type: 'text', text: '<user_query>\nrun tests\n</user_query>' }],
          prompt_index: 7
        },
        { type: 'assistant', content: 'all passed', model_id: 'agent-gateway/auto' }
      ])
    )
    await writeFile(
      join(root, 'updates.jsonl'),
      jsonLines([
        {
          timestamp: 10,
          method: 'session/update',
          params: {
            update: {
              sessionUpdate: 'user_message_chunk',
              content: { type: 'text', text: 'run tests' },
              _meta: { promptIndex: 7 }
            },
            _meta: { agentTimestampMs: 1_780_000_010_500 }
          }
        },
        {
          timestamp: 11,
          method: 'session/update',
          params: {
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'all ' }
            },
            _meta: { agentTimestampMs: 1_780_000_011_000, promptId: 'prompt-7' }
          }
        },
        {
          timestamp: 12,
          method: 'session/update',
          params: {
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'passed' }
            },
            _meta: { agentTimestampMs: 1_780_000_012_000, promptId: 'prompt-7' }
          }
        }
      ])
    )

    const result = await readNativeChatTranscript('grok', 'grok-session', { filePath })

    expect(result).toMatchObject({
      messages: [
        { role: 'user', timestamp: 1_780_000_010_500, turnId: 'grok-prompt:7' },
        { role: 'assistant', timestamp: 1_780_000_012_000 }
      ]
    })
  })

  it('keeps unknown Grok timestamps null when update evidence is absent', async () => {
    const filePath = await writeFixture('orca-native-chat-grok-no-time-', [
      {
        type: 'user',
        content: [{ type: 'text', text: '<user_query>\nhello\n</user_query>' }],
        prompt_index: 1
      },
      { type: 'assistant', content: 'hi' }
    ])

    const result = await readNativeChatTranscript('grok', 'grok-session', { filePath })

    expect(result).toMatchObject({
      messages: [
        { role: 'user', timestamp: null },
        { role: 'assistant', timestamp: null }
      ]
    })
  })
})

describe('readNativeChatTranscript (errors)', () => {
  // Why: ENOENT after a successful resolve is the same first-flush/rotation
  // race as an unresolved path (#8401) — it must stay retry-worthy.
  it('marks an ENOENT on a directly-passed path as notFound (vanished after resolve)', async () => {
    const result = await readNativeChatTranscript('claude', 'sess', {
      filePath: join(tmpdir(), 'orca-native-chat-does-not-exist.jsonl')
    })
    expect('error' in result).toBe(true)
    if ('error' in result) {
      expect(result.notFound).toBe(true)
    }
  })

  it('returns a real read error (no notFound) when the path exists but is unreadable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-unreadable-'))
    tempRoots.push(root)
    // A directory instead of a file fails the read with a non-ENOENT error.
    const result = await readNativeChatTranscript('claude', 'sess', { filePath: root })
    expect('error' in result).toBe(true)
    if ('error' in result) {
      expect(result.notFound).toBeUndefined()
    }
  })

  // Why: a just-created Claude Code session's transcript can take up to minutes
  // to exist on disk (#8401) — the miss must be marked retry-worthy so callers
  // above (cache, watch, renderer) don't settle into a permanent error.
  it('marks an unresolved session as notFound so callers know to retry', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-noresolve-'))
    tempRoots.push(root)
    const result = await readNativeChatTranscript('claude', 'missing', {
      claudeProjectsDir: join(root, 'empty')
    })
    expect('error' in result).toBe(true)
    if ('error' in result) {
      expect(result.notFound).toBe(true)
    }
  })
})

describe('readNativeChatTranscriptTailFile', () => {
  it('enriches a Grok tail page with correlated ACP update timestamps', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-native-chat-grok-tail-time-'))
    tempRoots.push(root)
    const filePath = join(root, 'chat_history.jsonl')
    await writeFile(
      filePath,
      `${jsonLines([
        {
          type: 'user',
          content: [{ type: 'text', text: '<user_query>\nhello\n</user_query>' }],
          prompt_index: 3
        },
        { type: 'assistant', content: 'hi there' }
      ])}\n`
    )
    await writeFile(
      join(root, 'updates.jsonl'),
      `${jsonLines([
        {
          method: 'session/update',
          params: {
            update: {
              sessionUpdate: 'user_message_chunk',
              content: { type: 'text', text: 'hello' },
              _meta: { promptIndex: 3 }
            },
            _meta: { agentTimestampMs: 1_780_000_020_000 }
          }
        },
        {
          method: 'session/update',
          params: {
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'hi there' }
            },
            _meta: { agentTimestampMs: 1_780_000_021_000 }
          }
        }
      ])}\n`
    )

    const result = await readNativeChatTranscriptTail({
      agent: 'grok',
      sessionId: 'grok-session',
      filePath,
      limit: 2
    })

    expect(result).toMatchObject({
      messages: [
        { role: 'user', timestamp: 1_780_000_020_000 },
        { role: 'assistant', timestamp: 1_780_000_021_000 }
      ]
    })
  })

  it('keeps a missing tail retry-worthy for the live-session seed', async () => {
    const result = await readNativeChatTranscriptTail({
      agent: 'claude',
      sessionId: 'sess',
      filePath: join(tmpdir(), 'orca-native-chat-tail-does-not-exist.jsonl'),
      limit: 40
    })

    expect(result).toMatchObject({ notFound: true })
  })

  it('windows to nothing for a non-positive limit instead of the whole tail', async () => {
    const decode = nativeChatLineDecoderForAgent('claude')!
    const filePath = await writeFixture('orca-native-chat-tail-limit-', [
      {
        type: 'assistant',
        uuid: 'a-1',
        message: { role: 'assistant', content: [{ type: 'text', text: 'one' }] }
      },
      {
        type: 'assistant',
        uuid: 'a-2',
        message: { role: 'assistant', content: [{ type: 'text', text: 'two' }] }
      }
    ])

    const result = await readNativeChatTranscriptTailFile(filePath, 0, decode, true)

    expect(result.messages).toEqual([])
    expect(result.hasMore).toBe(false)
  })
})
