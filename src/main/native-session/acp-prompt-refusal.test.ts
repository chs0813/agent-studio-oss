import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkBuddyAcpSessionAdapter } from './workbuddy-acp'
import { GrokAcpSessionAdapter } from './grok-acp'
import { OpenClawAcpSessionAdapter } from './openclaw-acp'
import {
  spawnNativeSessionProcess,
  type NativeSessionChildProcess,
  type NativeSessionSpawn
} from './native-session-process'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import type * as GrokSessionCwdModule from './grok-session-cwd'

vi.mock('./grok-session-cwd', async (importOriginal) => ({
  ...(await importOriginal<typeof GrokSessionCwdModule>()),
  resolveGrokSessionModel: () => 'primary-model'
}))

const fixture = fileURLToPath(new URL('./workbuddy-acp-child.fixture.mjs', import.meta.url))
const adapters: ReturnType<typeof createAdapter>[] = []
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()))
})

function createAdapter(
  system: 'workbuddy' | 'grok' | 'openclaw',
  spawnProcess: NativeSessionSpawn
) {
  if (system === 'workbuddy') {
    return new WorkBuddyAcpSessionAdapter({
      spawnProcess,
      requestTimeoutMs: 1000,
      resolveRuntime: async () => ({
        executablePath: '/fixture/runtime',
        cliEntryPath: '/fixture/cli',
        productConfigPath: '/fixture/product.json',
        launchProductConfigPath: '/fixture/product.json',
        providerHome: '/fixture/home'
      })
    })
  }
  if (system === 'grok') {
    return new GrokAcpSessionAdapter({ command: 'fixture', spawnProcess, requestTimeoutMs: 1000 })
  }
  return new OpenClawAcpSessionAdapter({ command: 'fixture', spawnProcess, requestTimeoutMs: 1000 })
}

describe.each(['workbuddy', 'grok', 'openclaw'] as const)('%s native ACP refusal', (system) => {
  it.each(['refuse', 'refuse-json', 'refuse-empty'])(
    'keeps %s distinct from completion and a process exit',
    async (text) => {
      const events: NativeSessionEvent[] = []
      const children: NativeSessionChildProcess[] = []
      const adapter = createAdapter(system, (_program, _args, options) => {
        const child = spawnNativeSessionProcess(process.execPath, [fixture], {
          ...options,
          cwd: process.cwd()
        })
        children.push(child)
        return child
      })
      adapters.push(adapter)
      adapter.onEvent((event) => events.push(event))
      const binding = { agent: system, sessionId: 'agent:canary:main', cwd: '/fixture/project' }
      const reason =
        text === 'refuse-empty'
          ? 'native_session_prompt_refused'
          : 'Authentication required. Please use /login command to sign in to your account'
      await adapter.resume(binding)
      await expect(adapter.send(binding, text)).rejects.toThrow(reason)
      expect(events.findLast((event) => event.lifecycle)).toMatchObject({
        error: reason,
        terminalFailure: true,
        lifecycle: { state: 'interrupted' }
      })
      expect(events.some((event) => event.lifecycle?.state === 'completed')).toBe(false)
      expect(children).toHaveLength(1)
      expect(children[0]?.exitCode).toBeNull()
    }
  )
})
