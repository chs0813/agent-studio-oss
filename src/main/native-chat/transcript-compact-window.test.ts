import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readNativeChatTranscriptTail } from './transcript-tail-reader'
import { compactArchiveBeforeOffset } from '../../shared/native-chat-compact-boundary'

let tempRoots: string[] = []

afterEach(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })))
  tempRoots = []
})

async function writeJsonl(prefix: string, records: unknown[]): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  tempRoots.push(root)
  const filePath = join(root, 'transcript.jsonl')
  await writeFile(filePath, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`)
  return filePath
}

function user(id: string, text: string): unknown {
  return {
    type: 'user',
    uuid: id,
    timestamp: '2026-11-08T00:00:00.000Z',
    message: { role: 'user', content: text }
  }
}

function boundary(id: string): unknown {
  return {
    type: 'system',
    subtype: 'compact_boundary',
    uuid: id,
    timestamp: '2026-11-08T00:00:01.000Z'
  }
}

const SUMMARY = '  kept verbatim\nsecond line  '

function summary(id: string): unknown {
  return {
    type: 'user',
    uuid: id,
    isCompactSummary: true,
    timestamp: '2026-11-08T00:00:02.000Z',
    message: { role: 'user', content: SUMMARY }
  }
}

function ids(result: { messages?: { id: string }[] } | { error: string }): string[] {
  if (!('messages' in result) || !result.messages) {
    throw new Error('expected messages')
  }
  return result.messages.map((message) => message.id)
}

describe('Claude compact tail window', () => {
  it('keeps the latest boundary, the summary, and the messages after it', async () => {
    const filePath = await writeJsonl('claude-compact-one-', [
      user('old-user', 'before'),
      user('old-assistant', 'also before'),
      boundary('boundary'),
      summary('summary'),
      user('new-user', 'after')
    ])
    const result = await readNativeChatTranscriptTail({
      agent: 'claude',
      sessionId: 'sess',
      filePath,
      limit: 300
    })
    expect(ids(result)).toEqual(['boundary', 'summary', 'new-user'])
    if (!('messages' in result)) {
      throw new Error('expected messages')
    }
    expect(result.messages[1]).toMatchObject({
      role: 'system',
      blocks: [{ type: 'text', text: SUMMARY, presentation: 'compact-summary' }]
    })
    expect(result.hasMore).toBe(true)
    expect(result.beforeOffset).toBeGreaterThan(0)
  })

  it('cuts at the latest boundary when several are inside the window', async () => {
    const filePath = await writeJsonl('claude-compact-many-', [
      user('old', 'before'),
      boundary('boundary-1'),
      user('middle', 'between'),
      boundary('boundary-2'),
      summary('summary'),
      user('new-user', 'after')
    ])
    const result = await readNativeChatTranscriptTail({
      agent: 'claude',
      sessionId: 'sess',
      filePath,
      limit: 300
    })
    expect(ids(result)).toEqual(['boundary-2', 'summary', 'new-user'])
  })

  it('leaves the newest window unchanged when the boundary is outside it', async () => {
    const after = Array.from({ length: 301 }, (_, index) => user(`new-${index}`, `turn ${index}`))
    const filePath = await writeJsonl('claude-compact-outside-', [
      user('old', 'before'),
      boundary('boundary'),
      ...after
    ])
    const result = await readNativeChatTranscriptTail({
      agent: 'claude',
      sessionId: 'sess',
      filePath,
      limit: 300
    })
    expect(ids(result)).toEqual(
      after.slice(-300).map((record) => (record as { uuid: string }).uuid)
    )
    if (!('messages' in result)) {
      throw new Error('expected messages')
    }
    expect(result.messages.some((message) => message.id === 'boundary')).toBe(false)
    expect(result.hasMore).toBe(true)
  })

  it('reads messages from before the boundary when paged with beforeOffset', async () => {
    const filePath = await writeJsonl('claude-compact-page-', [
      user('old-user', 'before'),
      user('older-still', 'also before'),
      boundary('boundary'),
      summary('summary'),
      user('new-user', 'after')
    ])
    const tail = await readNativeChatTranscriptTail({
      agent: 'claude',
      sessionId: 'sess',
      filePath,
      limit: 300
    })
    if (!('messages' in tail)) {
      throw new Error('expected messages')
    }
    const page = await readNativeChatTranscriptTail({
      agent: 'claude',
      sessionId: 'sess',
      filePath,
      limit: 300,
      beforeOffset: tail.beforeOffset
    })
    expect(ids(page)).toEqual(['old-user', 'older-still'])
    expect(ids(page)).not.toContain('new-user')
    expect(ids(page)).not.toContain('summary')
  })
})

describe('Codex compacted records', () => {
  it('keeps messages on both sides of a compacted record', async () => {
    const filePath = await writeJsonl('codex-compacted-', [
      {
        type: 'message',
        id: 'before',
        timestamp: '2026-11-08T00:00:00.000Z',
        role: 'user',
        content: [{ type: 'input_text', text: 'before' }]
      },
      { type: 'compacted', id: 'compacted-1' },
      {
        type: 'message',
        id: 'after',
        timestamp: '2026-11-08T00:00:02.000Z',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'after' }]
      }
    ])
    const result = await readNativeChatTranscriptTail({
      agent: 'codex',
      sessionId: 'sess',
      filePath,
      limit: 300
    })
    expect(ids(result)).toEqual(['before', 'after'])
    if (!('hasMore' in result)) {
      throw new Error('expected a tail')
    }
    expect(result.hasMore).toBe(false)
  })
})

describe('Claude compaction inside a turn', () => {
  it('keeps a turn the compaction fell inside from its prompt, so its steps fold as one run', async () => {
    const tool = (id: string): unknown => ({
      type: 'assistant',
      uuid: id,
      timestamp: '2026-11-08T00:00:01.500Z',
      message: {
        id: `msg-${id}`,
        role: 'assistant',
        content: [{ type: 'tool_use', id: `call-${id}`, name: 'Bash', input: { command: 'ls' } }]
      }
    })
    const filePath = await writeJsonl('claude-compact-mid-turn-', [
      user('old-user', 'earlier turn'),
      user('prompt', 'long task'),
      tool('before-step'),
      boundary('boundary'),
      summary('summary'),
      tool('after-step')
    ])
    const result = await readNativeChatTranscriptTail({
      agent: 'claude',
      sessionId: 'sess',
      filePath,
      limit: 300
    })
    expect(ids(result)).toEqual([
      'prompt',
      'msg-before-step',
      'boundary',
      'summary',
      'msg-after-step'
    ])
    if (!('messages' in result)) {
      throw new Error('expected messages')
    }
    expect(result.hasMore).toBe(true)
    // The earlier turn is still reachable as the compact archive behind the window.
    expect(compactArchiveBeforeOffset(result.messages, result.hasMore, result.beforeOffset)).toBe(
      result.beforeOffset
    )
    expect(result.beforeOffset).toBeGreaterThan(0)
  })

  it('still cuts at a compaction that ran between turns', async () => {
    const filePath = await writeJsonl('claude-compact-between-', [
      user('prompt', 'finished task'),
      boundary('boundary'),
      summary('summary'),
      user('next', 'new task')
    ])
    const result = await readNativeChatTranscriptTail({
      agent: 'claude',
      sessionId: 'sess',
      filePath,
      limit: 300
    })
    expect(ids(result)).toEqual(['boundary', 'summary', 'next'])
  })
})
