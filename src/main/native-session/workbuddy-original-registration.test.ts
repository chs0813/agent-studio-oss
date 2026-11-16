import { existsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import * as path from 'node:path'
import { runInNewContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { runProcess } from '../../shared/child-process/run-process'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { WorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import { ensureWorkBuddyDesktopSession } from './workbuddy-original-registration'
import { workBuddyOriginalRegistrationScript } from './workbuddy-original-registration-script'

const runtime = {
  executablePath: '/installed/WorkBuddy.app/Contents/MacOS/WorkBuddy',
  cliEntryPath: '/installed/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/bin/codebuddy',
  productConfigPath:
    '/installed/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli/product.json',
  launchProductConfigPath: '/original/workbuddy/cache/studio-launch-product-config.json',
  providerHome: '/original/workbuddy'
}
const discoveryHomes: string[] = []
afterEach(async () => {
  await Promise.all(
    discoveryHomes.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  )
})
function binding(sessionId: string): NativeSessionBinding {
  return { agent: 'workbuddy', sessionId, cwd: '/projects/test' }
}
function original(sessionId: string): WorkBuddyDesktopSession {
  return {
    sessionId,
    cwd: '/projects/test',
    displayName: null,
    model: null,
    effort: null,
    permissionMode: null,
    expertId: null,
    createdAtMs: 1,
    updatedAtMs: 1,
    lastActivityAtMs: null,
    deletedAtMs: null,
    desktopStatus: 'pending'
  }
}
function fixture(sessionId: string) {
  const readSession = vi.fn().mockReturnValueOnce(null).mockReturnValue(original(sessionId))
  const run = vi.fn<typeof runProcess>(async (spec) => {
    spec.onChildTerminated?.()
    return {
      code: 0,
      signal: null,
      timedOut: false,
      stderr: 'private vendor diagnostics',
      stdout: `${JSON.stringify({ studioWorkBuddyOwner: true, sessionId, ok: true })}\n`
    }
  })
  return { run, readSession, databaseExists: async () => true }
}

describe('WorkBuddy original App registration owner', () => {
  it('registers a new native session with its source Expert through the original metadata owner', async () => {
    const source = {
      ...original('source-expert'),
      expertId: 'original-expert',
      expertMarketplace: 'experts',
      expertRuntimeIdentity: 'expert-v2:original-reference'
    }
    const options = fixture('new-expert')
    let indexed = false
    options.readSession.mockReset().mockImplementation((_dbPath, sessionId) =>
      sessionId === source.sessionId
        ? source
        : indexed
          ? {
              ...original('new-expert'),
              expertId: source.expertId,
              expertMarketplace: source.expertMarketplace,
              expertRuntimeIdentity: source.expertRuntimeIdentity
            }
          : null
    )
    options.run.mockImplementation(async (spec) => {
      const input = JSON.parse(spec.input ?? '{}')
      discoveryHomes.push(input.discoveryHome)
      expect(input.expert).toEqual({
        expertId: source.expertId,
        expertMarketplace: source.expertMarketplace,
        expertRuntimeIdentity: source.expertRuntimeIdentity
      })
      indexed = true
      spec.onChildTerminated?.()
      return {
        code: 0,
        signal: null,
        timedOut: false,
        stderr: '',
        stdout: JSON.stringify({ studioWorkBuddyOwner: true, sessionId: 'new-expert', ok: true })
      }
    })
    await ensureWorkBuddyDesktopSession(
      runtime,
      { ...binding('new-expert'), sourceSessionId: source.sessionId },
      options
    )
    await ensureWorkBuddyDesktopSession(
      runtime,
      { ...binding('new-expert'), sourceSessionId: source.sessionId },
      options
    )
    expect(options.run).toHaveBeenCalledTimes(1)
  })
  it.each(['5.7.6', '5.8.4'])(
    'closes the %s native owner exactly once when SIGTERM interrupts registration',
    async (version) => {
      const stop = vi.fn(async () => {})
      const onStop = vi.fn(async () => {})
      const close = vi.fn()
      const invokeLocal = vi.fn(() => new Promise(() => {}))
      const signals = new Map<string, () => void>()
      const stdout: string[] = []
      let complete: ((code: number) => void) | undefined
      const exited = new Promise<number>((resolve) => {
        complete = resolve
      })
      const modules: Record<string, unknown> = {
        'package.json': { version },
        'netdrive-env-route.js': { La: async () => ({}) },
        'sidecar-manager.js': { i: () => ({ onStop }) },
        'workbuddy-product-config.js': { N() {} },
        'code-cache.js': {
          vt() {},
          ot() {},
          Ci() {},
          Dn() {},
          st() {},
          g() {},
          _() {},
          l: () => ({ onStop })
        },
        'credential-protection.js': { t() {} },
        'daemon-bootstrap.js': {
          t: async () => ({ stop, server: { invokeLocal } }),
          s: {}
        },
        'celljs-deps.js': { t: () => ({}) },
        'log-acl-guard.js': { Ha: async () => ({}), to() {}, _o() {} },
        'module-base.js': { t: {} },
        'module.app-server.js': { t: {} },
        'app-server-database2.js': { t: () => ({ close }) }
      }
      runInNewContext(workBuddyOriginalRegistrationScript(), {
        require: (file: string) =>
          file === 'node:path'
            ? path
            : file === 'node:fs'
              ? {
                  readFileSync: () =>
                    JSON.stringify({
                      providerHome: '/original',
                      discoveryHome: '/owned',
                      sessionId: 'interrupted-index',
                      cwd: '/work'
                    }),
                  existsSync: () => true
                }
              : modules[path.basename(file)],
        console: { log() {}, error() {} },
        setTimeout,
        process: {
          argv: ['', '/original/app.asar'],
          platform: 'darwin',
          env: {},
          on: (signal: string, listener: () => void) => signals.set(signal, listener),
          listeners: (signal: string) => (signals.has(signal) ? [signals.get(signal)] : []),
          stdout: { write: (text: string) => stdout.push(text) },
          exit: (code: number) => complete?.(code)
        }
      })
      await vi.waitFor(() => expect(invokeLocal).toHaveBeenCalledOnce())
      expect(signals.has('SIGTERM')).toBe(true)
      signals.get('SIGTERM')?.()
      signals.get('SIGTERM')?.()
      await expect(exited).resolves.toBe(1)
      expect(stop).toHaveBeenCalledOnce()
      expect(onStop).toHaveBeenCalledOnce()
      expect(close).toHaveBeenCalledOnce()
      expect(JSON.parse(stdout.join(''))).toEqual({
        studioWorkBuddyOwner: true,
        sessionId: 'interrupted-index',
        ok: false,
        error: 'workbuddy_original_owner_interrupted'
      })
    }
  )
  it('uses the installed original service and requires independent exact-ID index readback', async () => {
    const b = binding('register-index')
    const f = fixture(b.sessionId)
    await expect(ensureWorkBuddyDesktopSession(runtime, b, f)).resolves.toBeUndefined()
    const spec = f.run.mock.calls[0][0]
    expect(spec.program).toBe(runtime.executablePath)
    expect(spec.args?.[2]).toBe('/installed/WorkBuddy.app/Contents/Resources/app.asar')
    const request = JSON.parse(spec.input ?? '')
    discoveryHomes.push(request.discoveryHome)
    expect(request).toEqual({
      providerHome: runtime.providerHome,
      discoveryHome: expect.any(String),
      sessionId: b.sessionId,
      cwd: b.cwd
    })
    expect(request.discoveryHome).not.toBe(runtime.providerHome)
    expect(existsSync(request.discoveryHome)).toBe(false)
    expect(spec.terminationBarrier).toBe(true)
    expect(spec.env?.WORKBUDDY_CONFIG_DIR).toBe(runtime.providerHome)
    expect(spec.env?.WORKBUDDY_CLI_PREWARM_POOL_SIZE).toBe('0')
    expect(f.readSession).toHaveBeenLastCalledWith('/original/workbuddy/workbuddy.db', b.sessionId)
  })

  it('returns an already indexed original identity without starting another owner', async () => {
    const b = binding('already-indexed')
    const f = fixture(b.sessionId)
    f.readSession.mockReset().mockReturnValue(original(b.sessionId))
    await ensureWorkBuddyDesktopSession(runtime, b, f)
    expect(f.run).not.toHaveBeenCalled()
  })

  it('rejects a changed workspace before writing the original directory', async () => {
    const b = binding('wrong-workspace')
    const f = fixture(b.sessionId)
    f.readSession.mockReset().mockReturnValue({ ...original(b.sessionId), cwd: '/someone/else' })
    await expect(ensureWorkBuddyDesktopSession(runtime, b, f)).rejects.toThrow('binding_conflict')
    expect(f.run).not.toHaveBeenCalled()
  })

  it('does not accept a foreign native receipt or leak vendor diagnostics', async () => {
    const b = binding('foreign-receipt')
    const f = fixture(b.sessionId)
    f.run.mockImplementation(async (spec) => {
      spec.onChildTerminated?.()
      return {
        code: 0,
        signal: null,
        timedOut: false,
        stderr: 'secret-vendor-value',
        stdout: JSON.stringify({ studioWorkBuddyOwner: true, sessionId: 'different-id', ok: true })
      }
    })
    await expect(ensureWorkBuddyDesktopSession(runtime, b, f)).rejects.toThrow(
      'workbuddy_original_registration_failed'
    )
  })

  it('does not turn a successful worker into success without its original index row', async () => {
    const b = binding('missing-index-readback')
    const f = fixture(b.sessionId)
    f.readSession.mockReset().mockReturnValue(null)
    await expect(ensureWorkBuddyDesktopSession(runtime, b, f)).rejects.toThrow('readback_mismatch')
  })

  it('coalesces concurrent finalization of the same original identity', async () => {
    const b = binding('same-id-coalesced')
    const f = fixture(b.sessionId)
    const first = ensureWorkBuddyDesktopSession(runtime, b, f)
    const second = ensureWorkBuddyDesktopSession(runtime, b, f)
    expect(second).toBe(first)
    await first
    expect(f.run).toHaveBeenCalledOnce()
  })

  it('retains an unverified owner and never launches a replacement on a retry', async () => {
    const b = binding('unverified-owner')
    const f = fixture(b.sessionId)
    f.run.mockImplementation(async (spec) => {
      const { discoveryHome } = JSON.parse(spec.input ?? '')
      discoveryHomes.push(discoveryHome)
      return { code: null, signal: null, timedOut: true, stdout: '', stderr: '' }
    })
    await expect(ensureWorkBuddyDesktopSession(runtime, b, f)).rejects.toThrow('exit_unverifiable')
    await expect(ensureWorkBuddyDesktopSession(runtime, b, f)).rejects.toThrow('exit_unverifiable')
    expect(f.run).toHaveBeenCalledOnce()
    expect(existsSync(discoveryHomes[0])).toBe(true)
  })

  it('allows a new owner only after the failed original worker has actually terminated', async () => {
    const b = binding('failed-worker-closed')
    const f = fixture(b.sessionId)
    f.readSession
      .mockReset()
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(null)
      .mockReturnValue(original(b.sessionId))
    f.run.mockImplementationOnce(async (spec) => {
      spec.onChildTerminated?.()
      return { code: 1, signal: null, timedOut: false, stdout: '', stderr: 'private failure' }
    })
    await expect(ensureWorkBuddyDesktopSession(runtime, b, f)).rejects.toThrow(
      'registration_failed'
    )
    await expect(ensureWorkBuddyDesktopSession(runtime, b, f)).resolves.toBeUndefined()
    expect(f.run).toHaveBeenCalledTimes(2)
  })
})
