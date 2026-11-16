import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readNativeChatSession } from './native-chat-read-session'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function claudeTranscript(turns: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'read-session-window-'))
  dirs.push(dir)
  const path = join(dir, 'session.jsonl')
  const lines = Array.from({ length: turns }, (_, index) => ({
    type: 'user',
    uuid: `u-${index}`,
    timestamp: '2026-11-06T10:00:00.000Z',
    message: { role: 'user', content: [{ type: 'text', text: `turn ${index}` }] }
  }))
  writeFileSync(path, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  return path
}

const textOf = (message: { blocks: { type: string; text?: string }[] }): string | undefined =>
  message.blocks.find((block) => block.type === 'text')?.text

describe('readNativeChatSession Claude window', () => {
  it('returns only the newest messages and widens when a larger limit is asked for', async () => {
    const transcriptPath = claudeTranscript(40)
    const args = { agent: 'claude', sessionId: 'session-1', transcriptPath } as const
    const first = await readNativeChatSession({ ...args, limit: 5 }, new Map())
    expect('messages' in first && first.messages.map(textOf)).toEqual([
      'turn 35',
      'turn 36',
      'turn 37',
      'turn 38',
      'turn 39'
    ])
    const wider = await readNativeChatSession({ ...args, limit: 12 }, new Map())
    expect('messages' in wider && wider.messages.length).toBe(12)
    expect('messages' in wider && textOf(wider.messages[0])).toBe('turn 28')
  })

  it('returns the archive page before a compact boundary', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'read-session-compact-'))
    dirs.push(dir)
    const transcriptPath = join(dir, 'session.jsonl')
    const records = [
      {
        type: 'user',
        uuid: 'old-user',
        message: { role: 'user', content: [{ type: 'text', text: 'before' }] }
      },
      { type: 'system', subtype: 'compact_boundary', uuid: 'boundary' },
      {
        type: 'user',
        uuid: 'summary',
        isCompactSummary: true,
        message: { role: 'user', content: 'summary body' }
      },
      {
        type: 'user',
        uuid: 'new-user',
        message: { role: 'user', content: [{ type: 'text', text: 'after' }] }
      }
    ]
    writeFileSync(transcriptPath, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`)
    const tail = await readNativeChatSession(
      { agent: 'claude', sessionId: 'session-1', transcriptPath, limit: 300 },
      new Map()
    )
    expect(tail).toMatchObject({
      hasMore: true,
      messages: [{ id: 'boundary' }, { id: 'summary', role: 'system' }, { id: 'new-user' }]
    })
    if (!('beforeOffset' in tail) || typeof tail.beforeOffset !== 'number') {
      throw new Error('expected a compact archive offset')
    }
    const page = await readNativeChatSession(
      {
        agent: 'claude',
        sessionId: 'session-1',
        transcriptPath,
        limit: 300,
        beforeOffset: tail.beforeOffset
      },
      new Map()
    )
    expect(page).toMatchObject({ messages: [{ id: 'old-user' }] })
  })

  it('keeps a missing transcript retryable instead of settling it as an error', async () => {
    const result = await readNativeChatSession(
      { agent: 'claude', sessionId: 'missing', transcriptPath: '/nonexistent/x.jsonl', limit: 5 },
      new Map()
    )
    expect(result).toMatchObject({ error: expect.any(String) })
  })
})
