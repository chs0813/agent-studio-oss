import { describe, expect, it } from 'vitest'
import { CodexAppServerAdapter } from './codex-app-server'

describe('local Codex active-writer canary', () => {
  it.runIf(
    process.env.ORCA_LOCAL_CODEX_ACTIVE_WRITER_CANARY === '1' &&
      Boolean(process.env.ORCA_LOCAL_CODEX_THREAD_ID)
  )('loads an App-owned thread read-only and rejects a second writer', async () => {
    const threadId = process.env.ORCA_LOCAL_CODEX_THREAD_ID!
    const adapter = new CodexAppServerAdapter()
    const binding = { agent: 'codex' as const, sessionId: threadId }
    try {
      await expect(adapter.resume(binding)).resolves.toMatchObject({ runtimeSessionId: threadId })
      await expect(
        adapter.send(binding, 'STUDIO_ACTIVE_WRITER_GUARD_SHOULD_NOT_SEND')
      ).rejects.toMatchObject({ name: 'CodexActiveWriterError' })
    } finally {
      await adapter.close()
    }
  })
})
