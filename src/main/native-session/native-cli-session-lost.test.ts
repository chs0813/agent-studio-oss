import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NativeCliSessionAdapter } from './native-cli-session'

describe('NativeCliSessionAdapter.isSessionLost', () => {
  const directory = mkdtempSync(join(tmpdir(), 'claude-lost-'))
  const adapter = new NativeCliSessionAdapter('claude', {
    pendingCreatesDirectory: () => join(directory, 'pending'),
    sessionIdFactory: () => 'minted-session'
  })

  it('reports a bound Claude session whose transcript no longer exists', async () => {
    await expect(
      adapter.isSessionLost({
        agent: 'claude',
        sessionId: 'vanished',
        transcriptPath: join(directory, 'gone', 'vanished.jsonl')
      })
    ).resolves.toBe(true)
  })

  it('keeps a session that has a transcript or has not had its first turn', async () => {
    const transcript = join(directory, 'project', 'kept.jsonl')
    mkdirSync(join(directory, 'project'))
    writeFileSync(transcript, '{}\n')
    await expect(
      adapter.isSessionLost({ agent: 'claude', sessionId: 'kept', transcriptPath: transcript })
    ).resolves.toBe(false)
    const { runtimeSessionId } = await adapter.createSession({ agent: 'claude', sessionId: '' })
    await expect(
      adapter.isSessionLost({ agent: 'claude', sessionId: runtimeSessionId })
    ).resolves.toBe(false)
  })
})
