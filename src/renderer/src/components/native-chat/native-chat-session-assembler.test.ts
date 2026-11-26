import { describe, it, expect } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { assembleNativeChatSession, type NativeChatSources } from './native-chat-session-assembler'

function msg(
  overrides: Partial<NativeChatMessage> & Pick<NativeChatMessage, 'id'>
): NativeChatMessage {
  return {
    role: 'assistant',
    blocks: [{ type: 'text', text: '' }],
    timestamp: 0,
    source: 'transcript',
    ...overrides
  }
}

describe('assembleNativeChatSession', () => {
  it('collapses the same turn from hook + transcript to one message, transcript wins', () => {
    const hook = msg({
      id: 'hook-1',
      source: 'hook',
      turnId: 't1',
      blocks: [{ type: 'text', text: 'partial...' }],
      timestamp: 100
    })
    const transcript = msg({
      id: 'transcript-1',
      source: 'transcript',
      turnId: 't1',
      blocks: [{ type: 'text', text: 'final answer' }],
      timestamp: 100
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [transcript], hook: [hook] },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages).toHaveLength(1)
    expect(session.messages[0].source).toBe('transcript')
    expect(session.messages[0].blocks).toEqual([{ type: 'text', text: 'final answer' }])
    expect(session.status).toBe('ready')
  })

  it('keeps a known live timestamp when a higher-priority transcript copy is temporarily unknown', () => {
    const hook = msg({
      id: 'hook-grok-answer',
      source: 'hook',
      blocks: [{ type: 'text', text: 'GROK_UI_OK' }],
      timestamp: 1_787_981_845_024
    })
    const transcript = msg({
      id: 'transcript-grok-answer',
      source: 'transcript',
      blocks: [{ type: 'text', text: 'GROK_UI_OK' }],
      timestamp: null
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [transcript], hook: [hook] },
      sessionId: 'grok-session',
      agent: 'grok'
    })

    expect(session.messages).toEqual([
      {
        ...transcript,
        timestamp: hook.timestamp
      }
    ])
  })

  it('keeps timestamp evidence across an exact message-id match', () => {
    const hook = msg({
      id: 'shared-grok-answer',
      source: 'hook',
      blocks: [{ type: 'text', text: 'GROK_SHARED_ID_OK' }],
      timestamp: 101
    })
    const transcript = msg({
      id: 'shared-grok-answer',
      source: 'transcript',
      blocks: [{ type: 'text', text: 'GROK_SHARED_ID_OK' }],
      timestamp: null
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [transcript], hook: [hook] },
      sessionId: 'grok-session',
      agent: 'grok'
    })

    expect(session.messages).toEqual([{ ...transcript, timestamp: 101 }])
  })

  it('keeps the authoritative body and timestamp evidence across an explicit turn id', () => {
    const hook = msg({
      id: 'hook-grok-turn',
      source: 'hook',
      turnId: 'grok-turn-7',
      blocks: [{ type: 'text', text: 'partial answer' }],
      timestamp: 202
    })
    const transcript = msg({
      id: 'transcript-grok-turn',
      source: 'transcript',
      turnId: 'grok-turn-7',
      blocks: [{ type: 'text', text: 'final answer' }],
      timestamp: null
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [transcript], hook: [hook] },
      sessionId: 'grok-session',
      agent: 'grok'
    })

    expect(session.messages).toEqual([{ ...transcript, timestamp: 202 }])
  })

  it('collapses repeated same-source delivery frames that share an explicit turn id', () => {
    const first = msg({
      id: 'hook-user-1',
      source: 'hook',
      role: 'user',
      turnId: 'provider-turn-1',
      blocks: [{ type: 'text', text: 'test, please reply' }],
      timestamp: 100
    })
    const replay = msg({
      id: 'hook-user-1-replayed',
      source: 'hook',
      role: 'user',
      turnId: 'provider-turn-1',
      blocks: [{ type: 'text', text: 'test, please reply' }],
      timestamp: 100
    })

    const session = assembleNativeChatSession({
      sources: { hook: [first, replay] },
      sessionId: 's1',
      agent: 'grok'
    })

    expect(session.messages).toHaveLength(1)
    expect(session.messages[0]?.turnId).toBe('provider-turn-1')
  })

  it('sorts stably by timestamp then id for out-of-order appends', () => {
    const a = msg({ id: 'b', timestamp: 200, blocks: [{ type: 'text', text: 'four' }] })
    const b = msg({ id: 'a', timestamp: 100, blocks: [{ type: 'text', text: 'one' }] })
    const c = msg({ id: 'a2', timestamp: 100, blocks: [{ type: 'text', text: 'three' }] })
    const d = msg({ id: 'a1', timestamp: 100, blocks: [{ type: 'text', text: 'two' }] })

    const session = assembleNativeChatSession({
      sources: { transcript: [a, b, c, d] },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages.map((m) => m.id)).toEqual(['a', 'a1', 'a2', 'b'])
  })

  it('drops a scrape message when a transcript message covers the same turn', () => {
    const scrape = msg({
      id: 'scrape-1',
      source: 'scrape',
      role: 'user',
      blocks: [{ type: 'text', text: 'Run the tests' }],
      timestamp: null
    })
    const transcript = msg({
      id: 'transcript-1',
      source: 'transcript',
      role: 'user',
      blocks: [{ type: 'text', text: 'run the   tests' }],
      timestamp: 50
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [transcript], scrape: [scrape] },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages).toHaveLength(1)
    expect(session.messages[0].source).toBe('transcript')
  })

  it('merges Claude image source marker records into the following user prompt', () => {
    const imageSource = msg({
      id: 'u-image-source',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: '[Image: source: /Users/me/Downloads/3d.png]' }]
    })
    const prompt = msg({
      id: 'u-prompt',
      role: 'user',
      timestamp: 101,
      blocks: [{ type: 'text', text: '[Image #1] what do you see' }]
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [imageSource, prompt] },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages).toHaveLength(1)
    expect(session.messages[0]).toMatchObject({ id: 'u-prompt', role: 'user' })
    expect(session.messages[0].blocks).toEqual([
      { type: 'image-ref', path: '/Users/me/Downloads/3d.png' },
      { type: 'text', text: 'what do you see' }
    ])
  })

  it('folds equal-timestamp image companions before UUID ordering can split them', () => {
    const prompt = msg({
      id: 'a-prompt',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: '[Image #1] what do you see' }]
    })
    const companion = msg({
      id: 'z-companion',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: '[Image: source: /tmp/3d.png]' }]
    })

    const session = assembleNativeChatSession({
      // Arrival order is intentionally reversed; UUID order would be wrong too.
      sources: { transcript: [prompt, companion] },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages).toHaveLength(1)
    expect(session.messages[0]).toMatchObject({ id: 'a-prompt', role: 'user' })
    expect(session.messages[0]?.blocks).toEqual([
      { type: 'image-ref', path: '/tmp/3d.png' },
      { type: 'text', text: 'what do you see' }
    ])
  })

  it('keeps distinct equal-timestamp image companions with their adjacent prompts', () => {
    const firstPrompt = msg({
      id: 'a-first-prompt',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: '[Image #1] inspect the first' }]
    })
    const firstCompanion = msg({
      id: 'z-first-companion',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: '[Image: source: /tmp/first.png]' }]
    })
    const secondPrompt = msg({
      id: 'b-second-prompt',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: '[Image #1] inspect the second' }]
    })
    const secondCompanion = msg({
      id: 'y-second-companion',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: '[Image: source: /tmp/second.png]' }]
    })

    const session = assembleNativeChatSession({
      sources: {
        transcript: [firstPrompt, firstCompanion, secondPrompt, secondCompanion]
      },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages).toEqual([
      {
        ...firstPrompt,
        blocks: [
          { type: 'image-ref', path: '/tmp/first.png' },
          { type: 'text', text: 'inspect the first' }
        ]
      },
      {
        ...secondPrompt,
        blocks: [
          { type: 'image-ref', path: '/tmp/second.png' },
          { type: 'text', text: 'inspect the second' }
        ]
      }
    ])
  })

  it('does not move an equal-timestamp companion across an unrelated row', () => {
    const prompt = msg({
      id: 'a-prompt',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: '[Image #1] inspect this' }]
    })
    const unrelated = msg({
      id: 'm-answer',
      timestamp: 100,
      blocks: [{ type: 'text', text: 'unrelated' }]
    })
    const companion = msg({
      id: 'z-companion',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: '[Image: source: /tmp/image.png]' }]
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [prompt, unrelated, companion] },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages.map((message) => message.id)).toEqual([
      'a-prompt',
      'm-answer',
      'z-companion'
    ])
    expect(session.messages[0]?.blocks).toEqual([{ type: 'text', text: 'inspect this' }])
    expect(session.messages[2]?.blocks).toEqual([{ type: 'image-ref', path: '/tmp/image.png' }])
  })

  it('merges Claude image source markers into a trailing-marker prompt', () => {
    const imageSource = msg({
      id: 'u-image-source',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: '[Image: source: /Users/me/Downloads/3d.png]' }]
    })
    const prompt = msg({
      id: 'u-prompt',
      role: 'user',
      timestamp: 101,
      blocks: [{ type: 'text', text: 'what do you see[Image #1]' }]
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [imageSource, prompt] },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages).toHaveLength(1)
    expect(session.messages[0]).toMatchObject({ id: 'u-prompt', role: 'user' })
    expect(session.messages[0].blocks).toEqual([
      { type: 'image-ref', path: '/Users/me/Downloads/3d.png' },
      { type: 'text', text: 'what do you see' }
    ])
  })

  it('drops a scrape duplicate even when scrape is processed first by id', () => {
    const scrape = msg({
      id: 'shared-id',
      source: 'scrape',
      turnId: 't9',
      timestamp: 10
    })
    const transcript = msg({
      id: 'shared-id',
      source: 'transcript',
      turnId: 't9',
      timestamp: 10
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [transcript], scrape: [scrape] },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages).toHaveLength(1)
    expect(session.messages[0].source).toBe('transcript')
  })

  it('assembles an empty session to status empty without throwing', () => {
    const session = assembleNativeChatSession({
      sources: {},
      sessionId: null,
      agent: 'claude'
    })

    expect(session.messages).toEqual([])
    expect(session.status).toBe('empty')
    expect(session.sessionId).toBeNull()
  })

  it('honors an explicit status override', () => {
    const session = assembleNativeChatSession({
      sources: {},
      sessionId: null,
      agent: 'claude',
      status: 'loading'
    })
    expect(session.status).toBe('loading')
  })

  it('keeps two distinct tool-call-only same-role messages (no turnId, no text)', () => {
    const first = msg({
      id: 'tc-1',
      role: 'assistant',
      timestamp: 100,
      blocks: [{ type: 'tool-call', name: 'read', input: { path: 'a.txt' } }]
    })
    const second = msg({
      id: 'tc-2',
      role: 'assistant',
      timestamp: 200,
      blocks: [{ type: 'tool-call', name: 'read', input: { path: 'b.txt' } }]
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [first, second] },
      sessionId: 's1',
      agent: 'claude'
    })

    // Different tool inputs digest to different turn keys, so neither is dropped.
    expect(session.messages.map((m) => m.id)).toEqual(['tc-1', 'tc-2'])
  })

  it('keeps two identical consecutive user prompts (distinct ids) — #10', () => {
    // Same role, identical text, distinct ids: two genuinely distinct turns that
    // happen to share a prompt. Same source (transcript), so the text fallback
    // must NOT collapse them.
    const first = msg({
      id: 'u-1',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: 'run the tests' }]
    })
    const second = msg({
      id: 'u-2',
      role: 'user',
      timestamp: 200,
      blocks: [{ type: 'text', text: 'run the tests' }]
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [first, second] },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages.map((m) => m.id)).toEqual(['u-1', 'u-2'])
  })

  it('keeps identical same-source prompts even at the SAME timestamp — #10', () => {
    const first = msg({
      id: 'u-1',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: 'go' }]
    })
    const second = msg({
      id: 'u-2',
      role: 'user',
      timestamp: 100,
      blocks: [{ type: 'text', text: 'go' }]
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [first, second] },
      sessionId: 's1',
      agent: 'claude'
    })

    // Same source, so the source-gate keeps both even though text+timestamp match.
    expect(session.messages.map((m) => m.id).sort()).toEqual(['u-1', 'u-2'])
  })

  it('still collapses a cross-source same turn by text+timestamp, transcript wins', () => {
    const hook = msg({
      id: 'hook-1',
      source: 'hook',
      role: 'assistant',
      timestamp: 100,
      blocks: [{ type: 'text', text: 'the answer' }]
    })
    const transcript = msg({
      id: 'transcript-1',
      source: 'transcript',
      role: 'assistant',
      timestamp: 100,
      blocks: [{ type: 'text', text: 'the answer' }]
    })

    const session = assembleNativeChatSession({
      sources: { transcript: [transcript], hook: [hook] },
      sessionId: 's1',
      agent: 'claude'
    })

    expect(session.messages).toHaveLength(1)
    expect(session.messages[0].source).toBe('transcript')
  })

  it('carries an error message when provided', () => {
    const session = assembleNativeChatSession({
      sources: {},
      sessionId: null,
      agent: 'claude',
      status: 'error',
      error: 'transcript unreadable'
    })
    expect(session.status).toBe('error')
    expect(session.error).toBe('transcript unreadable')
  })
})

describe('Claude rows that share one message id', () => {
  const row = (blocks: NativeChatMessage['blocks']): NativeChatMessage => ({
    id: 'msg-1',
    role: 'assistant',
    blocks,
    timestamp: 10,
    source: 'transcript'
  })
  const thinking = row([{ type: 'text', text: 'Inspect', presentation: 'reasoning' }])
  const answer = row([{ type: 'text', text: 'One file' }])

  it('joins the thinking row and the answer row into one message', () => {
    const { messages } = assembleNativeChatSession({
      sources: { transcript: [thinking, answer] },
      sessionId: 's1',
      agent: 'claude'
    })
    expect(messages).toHaveLength(1)
    expect(messages[0]?.blocks).toEqual([...thinking.blocks, ...answer.blocks])
  })

  it('treats a re-read of the same row as a replay', () => {
    const { messages } = assembleNativeChatSession({
      sources: { transcript: [thinking, answer, answer] },
      sessionId: 's1',
      agent: 'claude'
    })
    expect(messages[0]?.blocks).toHaveLength(2)
  })
})

describe('history without provider times', () => {
  it('keeps replay order instead of sorting by id', () => {
    const row = (id: string, role: NativeChatMessage['role'], text: string): NativeChatMessage => ({
      id,
      role,
      blocks: [{ type: 'text', text }],
      timestamp: null,
      source: 'transcript'
    })
    const transcript = [
      row('hermes-history:0', 'user', 'Q'),
      row('hermes-history:reasoning:0', 'reasoning', 'thinking'),
      row('hermes-history:tool:t1', 'tool', 'write_file'),
      row('hermes-history:3', 'assistant', 'done'),
      ...Array.from({ length: 8 }, (_, index) =>
        row(`hermes-history:${index + 4}`, index % 2 ? 'assistant' : 'user', `m${index + 4}`)
      )
    ]
    const session = assembleNativeChatSession({
      sources: { transcript },
      sessionId: 's',
      agent: 'hermes'
    })
    expect(session.messages.map((message) => message.id)).toEqual(
      transcript.map((message) => message.id)
    )
  })
})

describe('assembleNativeChatSession distinct rows within one provider turn', () => {
  const row = (over: Partial<NativeChatMessage> & { id: string }): NativeChatMessage => ({
    role: 'assistant',
    source: 'transcript',
    turnId: 'turn-1',
    timestamp: 100,
    blocks: [{ type: 'text', text: over.id }],
    ...over
  })
  const assemble = (sources: NativeChatSources) =>
    assembleNativeChatSession({ sources, sessionId: 's', agent: 'codex' }).messages.map(
      (message) => message.id
    )

  it('keeps every commentary message and tool call a turn records', () => {
    const tool = (id: string, timestamp: number) =>
      row({
        id,
        role: 'tool',
        timestamp,
        blocks: [{ type: 'tool-call', name: 'shell', input: id, callId: id }]
      })
    expect(
      assemble({
        transcript: [
          row({ id: 'msg_a', blocks: [{ type: 'text', text: 'first I read the plan' }] }),
          tool('exec-1', 110),
          tool('exec-2', 120),
          row({ id: 'msg_b', timestamp: 200, blocks: [{ type: 'text', text: 'done' }] })
        ]
      })
    ).toEqual(['msg_a', 'exec-1', 'exec-2', 'msg_b'])
  })

  it('a late recorded earlier message does not replace the reply still streaming', () => {
    expect(
      assemble({
        transcript: [row({ id: 'msg_a', timestamp: 1_000 })],
        hook: [row({ id: 'msg_b', source: 'hook', timestamp: 9_000 })]
      })
    ).toEqual(['msg_a', 'msg_b'])
  })

  it('each recorded segment replaces its own live copy, not the latest one', () => {
    const live = (id: string, text: string, timestamp: number) =>
      row({ id, source: 'hook', timestamp, blocks: [{ type: 'text', text }] })
    const recorded = (id: string, text: string, timestamp: number) =>
      row({ id, timestamp, blocks: [{ type: 'text', text }] })
    expect(
      assemble({
        transcript: [recorded('r1', 'checking files', 1_000), recorded('r2', 'all done', 9_000)],
        hook: [live('t:assistant:1', 'checking', 1_000), live('t:assistant:2', 'all done', 9_000)]
      })
    ).toEqual(['r1', 'r2'])
  })
})
