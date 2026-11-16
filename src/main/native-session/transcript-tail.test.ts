import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readTranscriptTail } from './transcript-tail'

let dir = ''
afterEach(async () => {
  if (dir) {
    await rm(dir, { recursive: true, force: true })
  }
})

async function transcript(lines: string[]): Promise<string> {
  dir = await mkdtemp(join(tmpdir(), 'transcript-tail-'))
  const path = join(dir, 'session.jsonl')
  await writeFile(path, `${lines.join('\n')}\n`)
  return path
}

describe('reading the end of a long transcript', () => {
  it('stops at the first window that holds what the caller needs', async () => {
    const filler = Array.from(
      { length: 4000 },
      (_, index) => `{"n":${index},"pad":"${'x'.repeat(200)}"}`
    )
    const path = await transcript(['{"wanted":true}', ...filler, '{"last":true}'])
    const near = await readTranscriptTail(path, (lines) =>
      lines.some((line) => line.includes('last'))
    )
    expect(near.whole).toBe(false)
    expect(near.lines.at(-2)).toBe('{"last":true}')
    expect(near.lines.every((line) => line === '' || line.startsWith('{'))).toBe(true)
    const far = await readTranscriptTail(path, (lines) =>
      lines.some((line) => line.includes('wanted'))
    )
    expect(far.lines[0]).toBe('{"wanted":true}')
  })

  it('never reads past the byte limit', async () => {
    const filler = Array.from({ length: 2000 }, () => `{"pad":"${'y'.repeat(500)}"}`)
    const path = await transcript(['{"wanted":true}', ...filler])
    const { lines, whole } = await readTranscriptTail(path, () => false, 300 * 1024)
    expect(whole).toBe(false)
    expect(lines.join('\n').length).toBeLessThanOrEqual(300 * 1024)
    expect(lines.some((line) => line.includes('wanted'))).toBe(false)
  })
})
