import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  nativeChatLineDecoderForAgent,
  readNativeChatTranscriptTailFile
} from './transcript-tail-reader'
import { decodeClaudeTurnLifecycle, decodeCodexTurnLifecycle } from './transcript-turn-lifecycle'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function transcript(lines: unknown[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'tail-lifecycle-'))
  dirs.push(dir)
  const path = join(dir, 'session.jsonl')
  writeFileSync(path, `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`)
  return path
}

function claudeToolLoop(count: number): unknown[] {
  return Array.from({ length: count }, (_, index) => [
    {
      type: 'assistant',
      uuid: `a-${index}`,
      timestamp: '2026-10-24T10:12:00.000Z',
      message: {
        id: `m-${index}`,
        role: 'assistant',
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: `t-${index}`, name: 'Bash', input: { command: 'ls' } }]
      }
    },
    {
      type: 'user',
      uuid: `r-${index}`,
      timestamp: '2026-10-24T10:12:01.000Z',
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: `t-${index}`, content: 'ok' }]
      }
    }
  ]).flat()
}

describe('transcript tail lifecycle lookback', () => {
  it('keeps a long Claude tool turn working after its prompt leaves the message window', async () => {
    const path = transcript([
      {
        type: 'user',
        uuid: 'prompt',
        timestamp: '2026-10-24T10:11:15.000Z',
        message: { role: 'user', content: [{ type: 'text', text: 'check the status sync' }] }
      },
      ...claudeToolLoop(40)
    ])
    const result = await readNativeChatTranscriptTailFile(
      path,
      10,
      nativeChatLineDecoderForAgent('claude')!,
      true,
      undefined,
      decodeClaudeTurnLifecycle
    )
    expect(result.messages).toHaveLength(10)
    expect(result.hasMore).toBe(true)
    expect(result.lifecycle).toMatchObject({ state: 'working', turnId: 'prompt' })
  })

  it('does the same for a Codex turn whose start marker leaves the window', async () => {
    const path = transcript([
      {
        type: 'event_msg',
        timestamp: '2026-10-24T10:11:15.000Z',
        payload: { type: 'task_started', turn_id: 'turn-1' }
      },
      ...Array.from({ length: 30 }, (_, index) => ({
        type: 'response_item',
        timestamp: '2026-10-24T10:12:00.000Z',
        payload: {
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: `step ${index}` }]
        }
      }))
    ])
    const result = await readNativeChatTranscriptTailFile(
      path,
      5,
      nativeChatLineDecoderForAgent('codex')!,
      true,
      undefined,
      decodeCodexTurnLifecycle
    )
    expect(result.messages).toHaveLength(5)
    expect(result.lifecycle).toMatchObject({ state: 'working', turnId: 'turn-1' })
  })
})
