import { describe, expect, it, vi } from 'vitest'
import * as path from 'node:path'
import { runInNewContext } from 'node:vm'
import type { runProcess } from '../../shared/child-process/run-process'
import type { getWorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import {
  setWorkBuddyDesktopSessionArchived,
  setWorkBuddyDesktopSessionModel
} from './workbuddy-original-registration'
import { workBuddyOriginalRegistrationScript } from './workbuddy-original-registration-script'

const runtime = {
  executablePath: '/original/Electron',
  cliEntryPath: '/original/app.asar.unpacked/cli/bin/codebuddy',
  productConfigPath: '/original/app.asar.unpacked/cli/product.json',
  launchProductConfigPath: '/original/app.asar.unpacked/cli/product.json',
  providerHome: '/original/home'
}
const binding = { agent: 'workbuddy' as const, sessionId: 'native-archive-test', cwd: '/work' }

describe('original WorkBuddy archive owner', () => {
  it.each(
    ['5.7.6', '5.8.4'].flatMap((version) => [
      { version, mutation: { archived: true }, expectedPatch: { status: 'archived' } },
      {
        version,
        mutation: { model: 'custom-local:agent-gateway-auto' },
        expectedPatch: { model: 'custom-local:agent-gateway-auto' }
      }
    ])
  )(
    'uses the authenticated original UI port for $mutation and closes every owner',
    async ({ version, mutation, expectedPatch }) => {
      const patch = vi.fn(async () => {})
      const onStop = vi.fn(async () => {})
      const stop = vi.fn(async () => {})
      const close = vi.fn()
      const invokeLocal = vi.fn()
      const frames: string[] = []
      let exit: ((code: number) => void) | undefined
      const completed = new Promise<number>((resolve) => {
        exit = resolve
      })
      const signals: unknown[] = []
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
        'daemon-bootstrap.js': { t: async () => ({ stop, server: { invokeLocal } }), s: {} },
        'celljs-deps.js': {
          t: () => ({
            restOperations: {},
            authenticationManager: {
              sessionRestored: Promise.resolve(),
              currentSessionSubject: {
                getValue: () => ({ account: { uid: 'original-fixture-user' } })
              }
            }
          })
        },
        'log-acl-guard.js': { Ha: async () => ({}), to() {}, _o() {}, un: () => ({}) },
        'module-base.js': { t: {} },
        'module.app-server.js': { t: {} },
        'app-server-database2.js': { t: () => ({ close, getRawSqliteDb: () => ({}) }) },
        'conversations.js': { pt: () => ({}) },
        'handlers.js': {
          x: () => ({
            localConversations: { patchConversation: patch },
            conversationsService: {
              _disposeAll: async () => {
                throw new Error('native disposal failed')
              }
            }
          })
        }
      }
      modules['node.js'] = {
        n: () => ({
          localConversations: { patchConversation: patch },
          conversationsService: {
            _disposeAll: async () => {
              throw new Error('native disposal failed')
            }
          }
        })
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
                      sessionId: binding.sessionId,
                      cwd: binding.cwd,
                      ...mutation
                    }),
                  existsSync: () => true
                }
              : modules[path.basename(file)],
        console,
        setTimeout,
        process: {
          argv: ['native', '/original/app.asar'],
          env: {},
          listeners: () => signals,
          on: (_name: string, fn: unknown) => signals.push(fn),
          stdout: { write: (frame: string) => frames.push(frame) },
          exit: (code: number) => exit?.(code)
        }
      })
      expect(await completed).toBe(1)
      expect(patch).toHaveBeenCalledWith(binding.sessionId, expectedPatch)
      expect(invokeLocal).not.toHaveBeenCalled()
      expect(onStop).toHaveBeenCalledOnce()
      expect(stop).toHaveBeenCalledOnce()
      expect(close).toHaveBeenCalledOnce()
      expect(JSON.parse(frames[0])).toMatchObject({
        ok: false,
        error: 'workbuddy_original_owner_close_failed'
      })
    }
  )
  it.each([true, false])(
    'mutates and reads back the original archive flag (%s)',
    async (archived) => {
      let status = archived ? 'completed' : 'archived'
      const readSession = vi.fn<typeof getWorkBuddyDesktopSession>(() => ({
        ...binding,
        displayName: 'Original',
        model: null,
        effort: null,
        permissionMode: null,
        expertId: null,
        createdAtMs: 0,
        updatedAtMs: 0,
        lastActivityAtMs: null,
        deletedAtMs: null,
        desktopStatus: status
      }))
      const run = vi.fn<typeof runProcess>(async (spec) => {
        expect(JSON.parse(String(spec.input))).toMatchObject({
          archived,
          sessionId: binding.sessionId
        })
        status = archived ? 'archived' : 'active'
        spec.onChildTerminated?.()
        return {
          code: 0,
          signal: null,
          timedOut: false,
          stderr: '',
          stdout: JSON.stringify({
            studioWorkBuddyOwner: true,
            sessionId: binding.sessionId,
            ok: true
          })
        }
      })
      const options = { run, readSession, databaseExists: async () => true }
      await setWorkBuddyDesktopSessionArchived(runtime, binding, archived, options)
      expect(readSession).toHaveBeenCalledTimes(2)
      await setWorkBuddyDesktopSessionArchived(runtime, binding, archived, options)
      expect(run).toHaveBeenCalledTimes(1)
    }
  )

  it('rejects a deleted native record before starting an owner', async () => {
    const readSession = vi.fn<typeof getWorkBuddyDesktopSession>(() => null)
    const run = vi.fn<typeof runProcess>()
    await expect(
      setWorkBuddyDesktopSessionArchived(runtime, binding, true, {
        run,
        readSession,
        databaseExists: async () => true
      })
    ).rejects.toThrow('workbuddy_original_session_unavailable')
    expect(run).not.toHaveBeenCalled()
  })

  it.each([true, false])('requires original model readback, write applied: %s', async (applied) => {
    let model: string | null = null
    const readSession = vi.fn<typeof getWorkBuddyDesktopSession>(() => ({
      ...binding,
      displayName: null,
      model,
      effort: null,
      permissionMode: null,
      expertId: null,
      createdAtMs: 0,
      updatedAtMs: 0,
      lastActivityAtMs: null,
      deletedAtMs: null,
      desktopStatus: 'completed'
    }))
    const run = vi.fn<typeof runProcess>(async (spec) => {
      const request = JSON.parse(String(spec.input))
      expect(request).toMatchObject({ sessionId: binding.sessionId, model: 'native-auto' })
      expect(request.archived).toBeUndefined()
      if (applied) {
        model = request.model
      }
      spec.onChildTerminated?.()
      return {
        code: 0,
        signal: null,
        timedOut: false,
        stderr: '',
        stdout: JSON.stringify({
          studioWorkBuddyOwner: true,
          sessionId: binding.sessionId,
          ok: true
        })
      }
    })
    const options = { run, readSession, databaseExists: async () => true }
    const change = setWorkBuddyDesktopSessionModel(runtime, binding, 'native-auto', options)
    if (applied) {
      await change
      await setWorkBuddyDesktopSessionModel(runtime, binding, 'native-auto', options)
      expect(run).toHaveBeenCalledOnce()
    } else {
      await expect(change).rejects.toThrow('workbuddy_original_registration_readback_mismatch')
    }
  })
})
