import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { openNativeCanaryRuntime } from './room-v2-native-canary-runtime'
import type * as CodexAdapterModule from '../../src/main/native-session/codex-app-server'
import type * as GrokAdapterModule from '../../src/main/native-session/grok-acp'

const { codexOptions, grokOptions } = vi.hoisted(() => ({
  codexOptions: vi.fn(),
  grokOptions: vi.fn()
}))

vi.mock('../../src/main/native-session/codex-app-server', async (importOriginal) => {
  const actual = await importOriginal<typeof CodexAdapterModule>()
  return {
    CodexAppServerAdapter: class extends actual.CodexAppServerAdapter {
      constructor(options: ConstructorParameters<typeof actual.CodexAppServerAdapter>[0]) {
        super(options)
        codexOptions(options)
      }
    }
  }
})

vi.mock('../../src/main/native-session/grok-acp', async (importOriginal) => {
  const actual = await importOriginal<typeof GrokAdapterModule>()
  return {
    GrokAcpSessionAdapter: class extends actual.GrokAcpSessionAdapter {
      constructor(options: ConstructorParameters<typeof actual.GrokAcpSessionAdapter>[0]) {
        super(options)
        grokOptions(options)
      }
    }
  }
})

describe('Room real-provider canary permission constraints', () => {
  it.each(['codex', 'grok'] as const)(
    'constrains %s without overriding its command or model route',
    async (provider) => {
      const directory = mkdtempSync(join(tmpdir(), 'orca-room-canary-policy-'))
      const runtime = openNativeCanaryRuntime({
        provider,
        directory,
        agentId: 'acceptance-agent',
        context: { provider, cwd: directory, agentInstanceId: null, model: null }
      })
      try {
        const options = (provider === 'codex' ? codexOptions : grokOptions).mock.calls.at(-1)?.[0]
        expect(options).toMatchObject(
          provider === 'codex' ? { sandboxMode: 'read-only' } : { sandboxProfile: 'read-only' }
        )
        expect(options).not.toHaveProperty('command')
        expect(options).not.toHaveProperty('spawnProcess')
        expect(runtime.repository.listRooms()).toEqual([])
      } finally {
        await runtime.close()
        rmSync(directory, { recursive: true, force: true })
      }
    }
  )
})
