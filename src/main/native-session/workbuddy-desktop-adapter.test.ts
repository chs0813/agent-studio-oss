import { fileURLToPath } from 'node:url'
import { basename, join } from 'node:path'
import * as path from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import { spawnNativeSessionProcess, type NativeSessionSpawn } from './native-session-process'
import { createWorkBuddyDesktopAdapter } from './workbuddy-desktop-adapter'
import { ensureWorkBuddyDesktopSession } from './workbuddy-original-registration'
import type { runProcess } from '../../shared/child-process/run-process'
import { readNativeChatSession } from '../ipc/native-chat-read-session'

const readOriginalSession = vi.hoisted(() => vi.fn())
vi.mock('./workbuddy-desktop-sessions', () => ({ getWorkBuddyDesktopSession: readOriginalSession }))
const fixture = fileURLToPath(new URL('./workbuddy-acp-child.fixture.mjs', import.meta.url))
const desktop: WorkBuddyDesktopSession = {
  sessionId: 'original-workbuddy',
  cwd: '/original/project',
  displayName: 'Original agent',
  model: 'primary-model',
  effort: 'low',
  permissionMode: 'plan',
  expertId: null,
  createdAtMs: 1,
  updatedAtMs: 2,
  lastActivityAtMs: 2,
  deletedAtMs: null,
  desktopStatus: 'completed'
}
const adapters: ReturnType<typeof createWorkBuddyDesktopAdapter>[] = []
beforeEach(() => {
  readOriginalSession.mockReset().mockReturnValue(desktop)
})
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()))
})

function createAdapter(registerDesktopSession?: typeof ensureWorkBuddyDesktopSession) {
  const resolveRuntime = vi.fn(async () => ({
    executablePath: '/original/runtime',
    cliEntryPath: '/original/cli',
    productConfigPath: '/original/product.json',
    launchProductConfigPath: '/original/product.json',
    providerHome: '/original/product-home'
  }))
  const spawnProcess = vi.fn<NativeSessionSpawn>((_program, args, options) =>
    spawnNativeSessionProcess(process.execPath, [fixture, ...args.slice(1)], {
      ...options,
      cwd: process.cwd()
    })
  )
  const adapter = createWorkBuddyDesktopAdapter({
    resolveRuntime,
    spawnProcess,
    registerDesktopSession,
    requestTimeoutMs: 1000
  })
  adapters.push(adapter)
  return { adapter, resolveRuntime, spawnProcess }
}

function registrationOwner(version: string) {
  return vi.fn<typeof runProcess>(async (spec) => {
    const script = spec.args?.[1]
    if (!script) {
      throw new Error('registration script missing')
    }
    const stdout: string[] = []
    const code = await new Promise<number>((resolve) => {
      runInNewContext(script, {
        require: (file: string) => {
          if (file === 'node:path') {
            return path
          }
          if (file === 'node:fs') {
            return { readFileSync: () => spec.input }
          }
          if (basename(file) === 'package.json') {
            return { version }
          }
          throw new Error(`unexpected original owner module: ${file}`)
        },
        console: { log() {}, error() {} },
        process: {
          argv: ['', '/original/app.asar'],
          on() {},
          listeners: () => [],
          stdout: { write: (text: string) => stdout.push(text) },
          exit: resolve
        }
      })
    })
    spec.onChildTerminated?.()
    return { code, signal: null, timedOut: false, stderr: '', stdout: stdout.join('') }
  })
}

describe('WorkBuddy desktop product entry', () => {
  it('finalizes the SDK-created identity through the same installed product home', async () => {
    const register = vi.fn<typeof ensureWorkBuddyDesktopSession>(async () => {})
    const f = createAdapter(register)
    const input = { agent: 'workbuddy', sessionId: '', cwd: '/original/project' }
    const created = await f.adapter.createSession(input)
    const saved = { ...input, sessionId: created.runtimeSessionId }
    await f.adapter.ensureCreatedSession(saved)
    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ providerHome: '/original/product-home' }),
      saved
    )
    expect(f.resolveRuntime).toHaveBeenCalledOnce()
  })

  it('keeps a session usable when this WorkBuddy release cannot register it', async () => {
    const register = vi.fn<typeof ensureWorkBuddyDesktopSession>(async () => {
      throw new Error('workbuddy_original_owner_version_unsupported')
    })
    const f = createAdapter(register)
    const binding = { agent: 'workbuddy', sessionId: 'sid', cwd: '/work' } as const
    await expect(f.adapter.ensureCreatedSession(binding)).resolves.toBeUndefined()
    register.mockRejectedValueOnce(new Error('workbuddy_original_registration_failed'))
    await expect(f.adapter.ensureCreatedSession(binding)).rejects.toThrow(
      'workbuddy_original_registration_failed'
    )
  })

  it('opens a Room session on 5.9.4 when its source was never registered', async () => {
    readOriginalSession.mockReturnValue(null)
    const run = registrationOwner('5.9.4')
    const f = createAdapter((runtime, binding) =>
      ensureWorkBuddyDesktopSession(runtime, binding, { run, databaseExists: async () => true })
    )
    const input = {
      agent: 'workbuddy',
      sessionId: '',
      sourceSessionId: 'unregistered-main',
      cwd: '/work'
    }
    const created = await f.adapter.createSession(input)
    const binding = { ...input, sessionId: created.runtimeSessionId }
    await expect(f.adapter.ensureCreatedSession(binding)).resolves.toBeUndefined()
    await expect(f.adapter.resume(binding)).resolves.toMatchObject({
      runtimeSessionId: created.runtimeSessionId
    })
    expect(run).toHaveBeenCalledOnce()
    expect(readOriginalSession).toHaveBeenCalledWith(
      expect.stringContaining('workbuddy.db'),
      'unregistered-main'
    )
  })

  it.each(['5.9.4', '5.8.4'])('still refuses a deleted source on %s', async (version) => {
    readOriginalSession.mockImplementation((_db, sessionId) =>
      sessionId === 'deleted-main' ? { ...desktop, sessionId, deletedAtMs: 1 } : null
    )
    const run = registrationOwner(version)
    const f = createAdapter((runtime, binding) =>
      ensureWorkBuddyDesktopSession(runtime, binding, { run, databaseExists: async () => true })
    )
    await expect(
      f.adapter.ensureCreatedSession({
        agent: 'workbuddy',
        sessionId: `deleted-source-room-${version}`,
        sourceSessionId: 'deleted-main',
        cwd: '/work'
      })
    ).rejects.toThrow('workbuddy_source_session_unavailable')
    expect(run).not.toHaveBeenCalled()
  })

  it.each([
    { version: '5.7.6', indexed: false },
    { version: '5.7.6', indexed: true },
    { version: '5.8.4', indexed: false },
    { version: '5.8.4', indexed: true }
  ])(
    'still refuses an unregistered source on $version (target indexed=$indexed)',
    async ({ version, indexed }) => {
      const sessionId = `missing-source-room-${version}-${indexed}`
      readOriginalSession.mockImplementation((_db, id) =>
        indexed && id === sessionId ? { ...desktop, sessionId, cwd: '/work' } : null
      )
      const run = registrationOwner(version)
      const f = createAdapter((runtime, binding) =>
        ensureWorkBuddyDesktopSession(runtime, binding, { run, databaseExists: async () => true })
      )
      await expect(
        f.adapter.ensureCreatedSession({
          agent: 'workbuddy',
          sessionId,
          sourceSessionId: 'unregistered-main',
          cwd: '/work'
        })
      ).rejects.toThrow('workbuddy_source_session_unavailable')
    }
  )

  it('creates a native SID without looking up an empty original desktop identity', async () => {
    const { adapter, spawnProcess } = createAdapter()
    readOriginalSession.mockImplementation((_db, sessionId) => {
      if (!sessionId) {
        throw new Error('desktop lookup must not run for session/new')
      }
      return null
    })
    const created = await adapter.createSession({
      agent: 'workbuddy',
      sessionId: '',
      cwd: '/original/project'
    })
    expect(created.runtimeSessionId).toBe('created-workbuddy')
    expect(spawnProcess).toHaveBeenCalledOnce()
    expect(readOriginalSession).not.toHaveBeenCalledWith(expect.anything(), '')
  })

  it('routes generic history reads through the original SDK and resolves its original product home', async () => {
    const { adapter, resolveRuntime } = createAdapter()
    expect(adapter.getRuntimeFacts(desktop.sessionId)).toBeNull()
    const result = await readNativeChatSession(
      { agent: 'workbuddy', sessionId: desktop.sessionId },
      new Map([['workbuddy', adapter]])
    )
    expect(result).not.toHaveProperty('error')
    expect(resolveRuntime).toHaveBeenCalled()
    expect(readOriginalSession).toHaveBeenCalledWith(
      join('/original/product-home', 'workbuddy.db'),
      desktop.sessionId
    )
    expect(adapter.getRuntimeFacts(desktop.sessionId)).toMatchObject({
      sessionId: desktop.sessionId,
      model: desktop.model,
      approvalPolicy: desktop.permissionMode
    })
  })

  it('does not launch when the original desktop identity is missing', async () => {
    const { adapter, spawnProcess } = createAdapter()
    readOriginalSession.mockReturnValue(null)
    expect(
      await readNativeChatSession(
        { agent: 'workbuddy', sessionId: 'unknown' },
        new Map([['workbuddy', adapter]])
      )
    ).toMatchObject({ error: 'workbuddy_session_binding_invalid' })
    expect(spawnProcess).not.toHaveBeenCalled()
  })

  it('rejects a conflicting caller workspace rather than changing the original identity', async () => {
    const { adapter, spawnProcess } = createAdapter()
    await expect(
      adapter.resume({ agent: 'workbuddy', sessionId: desktop.sessionId, cwd: '/another/project' })
    ).rejects.toThrow('binding_conflict')
    expect(spawnProcess).not.toHaveBeenCalled()
  })
})
