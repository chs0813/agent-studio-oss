import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { transcriptStem, withoutCompressedTwins } from './compressed-transcript'
import { openTranscriptReadStream, readTranscriptSlice } from './wsl-transcript-fs-access'

const CONTENT = '{"type":"session_meta","payload":{"id":"abc"}}\n{"type":"message","text":"读取"}\n'

function compressedRollout(): string {
  const dir = mkdtempSync(join(tmpdir(), 'codex-zst-'))
  const path = join(dir, 'rollout-2026-11-10T12-19-54-abc.jsonl.zst')
  writeFileSync(path, zstdCompressSync(Buffer.from(CONTENT)))
  return path
}

async function readAll(stream: AsyncIterable<unknown>): Promise<string> {
  let text = ''
  for await (const chunk of stream) {
    text += String(chunk)
  }
  return text
}

describe('compressed Codex rollouts', () => {
  it('reads a .jsonl.zst rollout as its JSONL, from an offset too', async () => {
    const path = compressedRollout()
    expect(await readAll(openTranscriptReadStream(path, { encoding: 'utf-8' }, 'scan'))).toBe(
      CONTENT
    )
    const offset = CONTENT.indexOf('\n') + 1
    expect(
      await readAll(openTranscriptReadStream(path, { start: offset, encoding: 'utf-8' }, 'scan'))
    ).toBe(CONTENT.slice(offset))
    expect((await readTranscriptSlice(path, 0, 10, 'scan')).toString()).toBe(CONTENT.slice(0, 10))
  })

  it('keeps the plain rollout when Codex has both, and matches ids across both names', () => {
    expect(
      withoutCompressedTwins(
        ['/s/rollout-a.jsonl', '/s/rollout-a.jsonl.zst', '/s/rollout-b.jsonl.zst'],
        (p) => p
      )
    ).toEqual(['/s/rollout-a.jsonl', '/s/rollout-b.jsonl.zst'])
    expect(transcriptStem('rollout-x-abc.jsonl.zst')).toBe('rollout-x-abc')
    expect(transcriptStem('rollout-x-abc.jsonl')).toBe('rollout-x-abc')
  })
})
