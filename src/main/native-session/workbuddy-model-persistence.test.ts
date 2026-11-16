import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkBuddyAcpSessionAdapter } from './workbuddy-acp'
import type { WorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { spawnNativeSessionProcess, type NativeSessionSpawn } from './native-session-process'

const adapters: WorkBuddyAcpSessionAdapter[] = []
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()))
})
const binding = { agent: 'workbuddy', sessionId: 'saved-native', cwd: '/original/work' } as const
const runtime = {
  executablePath: '/original/runtime',
  cliEntryPath: '/original/cli',
  productConfigPath: '/original/product.json',
  launchProductConfigPath: '/original/product.json',
  providerHome: '/original/home'
}
const fixture = fileURLToPath(new URL('./workbuddy-acp-child.fixture.mjs', import.meta.url))

function setup() {
  let saved: WorkBuddyDesktopSession = {
    ...binding,
    displayName: null,
    model: 'primary-model',
    effort: null,
    permissionMode: null,
    expertId: null,
    createdAtMs: 1,
    updatedAtMs: 1,
    lastActivityAtMs: null,
    deletedAtMs: null,
    desktopStatus: 'completed'
  }
  const persist = vi.fn(async (_binding: NativeSessionBinding, model: string) => {
    saved = { ...saved, model }
  })
  const spawn = vi.fn<NativeSessionSpawn>((_program, args, options) =>
    spawnNativeSessionProcess(process.execPath, [fixture, ...args.slice(1)], {
      ...options,
      cwd: process.cwd()
    })
  )
  const create = () => {
    const options = {
      resolveRuntime: async () => runtime,
      readDesktopSession: (sessionId: string) =>
        sessionId === binding.sessionId ? saved : { ...saved, sessionId, model: 'primary-model' },
      spawnProcess: spawn,
      persistModelSelection: persist,
      requestTimeoutMs: 2000
    }
    const adapter = new WorkBuddyAcpSessionAdapter(options)
    adapters.push(adapter)
    return adapter
  }
  return { create, persist, spawn }
}

describe('WorkBuddy original model selection persistence', () => {
  it('saves an accepted model and seeds the same original SID after a cold bridge restart', async () => {
    const { create, persist, spawn } = setup()
    const first = create()
    await first.setSessionControl(binding, 'model', 'fast-model')
    expect(persist).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(binding), 'fast-model')
    await first.close()
    const controls = await create().getSessionControls(binding)
    expect(controls.options.find((option) => option.id === 'model')?.kind.currentValue).toBe(
      'fast-model'
    )
    expect(spawn.mock.calls[1]?.[1]).toEqual(
      expect.arrayContaining(['--session-id', binding.sessionId, '--model', 'fast-model'])
    )
  })

  it('does not save a model rejected by the native option contract', async () => {
    const { create, persist } = setup()
    await expect(
      create().setSessionControl(binding, 'model', 'not-in-native-catalog')
    ).rejects.toThrow()
    expect(persist).not.toHaveBeenCalled()
  })

  it('restores a Room child selection without changing its source session model', async () => {
    const { create, persist } = setup()
    const child = { ...binding, sourceSessionId: 'private-parent' }
    const first = create()
    await first.setSessionControl(child, 'model', 'fast-model')
    expect(persist).toHaveBeenCalledWith(expect.objectContaining(child), 'fast-model')
    await first.close()
    const controls = await create().getSessionControls(child)
    expect(controls.options.find((option) => option.id === 'model')?.kind.currentValue).toBe(
      'fast-model'
    )
  })

  it('does not report a persisted selection when the original metadata owner fails', async () => {
    const { create, persist } = setup()
    persist.mockRejectedValueOnce(new Error('original model save failed'))
    await expect(create().setSessionControl(binding, 'model', 'fast-model')).rejects.toThrow(
      'original model save failed'
    )
  })

  it('keeps the existing native writer reservation until model persistence finishes', async () => {
    const { create, persist } = setup()
    let release: () => void = () => {}
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    persist.mockImplementationOnce(async () => pending)
    const adapter = create()
    const changing = adapter.setSessionControl(binding, 'model', 'fast-model')
    try {
      await vi.waitFor(() => expect(persist).toHaveBeenCalledOnce())
      await expect(adapter.send(binding, 'next task')).rejects.toThrow('native_session_busy')
    } finally {
      release()
      await changing
    }
  })
})
