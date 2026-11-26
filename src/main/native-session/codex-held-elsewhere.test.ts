import { describe, expect, it, vi } from 'vitest'
import { CodexAppServerAdapter } from './codex-app-server'
import { FakeChild } from './codex-app-server-protocol.fixture'

describe('a Codex thread another app writes', () => {
  it('reports a thread another app writes, and re-asks once that app lets go', async () => {
    const resumeError = vi
      .fn<() => string | undefined>()
      .mockReturnValueOnce('thread thread-1 already has an active writer')
      .mockReturnValue(undefined)
    const child = new FakeChild(resumeError)
    const adapter = new CodexAppServerAdapter({ spawnProcess: vi.fn(() => child as never) })
    const binding = { agent: 'codex' as const, sessionId: 'thread-1' }
    await expect(adapter.isSessionHeldElsewhere(binding)).resolves.toBe(true)
    await expect(adapter.isSessionHeldElsewhere(binding)).resolves.toBe(false)
    expect(child.writes.filter((frame) => frame.method === 'thread/resume')).toHaveLength(2)
    await adapter.close()
  })
})
