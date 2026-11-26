import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkBuddyAcpSessionAdapter } from './workbuddy-acp'
import { WorkBuddyAcpBridge } from './workbuddy-acp-bridge'
import type { WorkBuddyDesktopSession } from './workbuddy-desktop-sessions'
import { spawnNativeSessionProcess, type NativeSessionSpawn } from './native-session-process'
import { workBuddyRuntimeLaunch } from './workbuddy-runtime'

const runtime = {
  executablePath: '/original/workbuddy-runtime',
  cliEntryPath: '/original/workbuddy-cli',
  productConfigPath: '/original/product.json',
  launchProductConfigPath: '/original/product.json',
  providerHome: '/original/workbuddy-home'
}
const desktop: WorkBuddyDesktopSession = {
  sessionId: 'original-workbuddy',
  cwd: '/original/project',
  displayName: 'Original native agent',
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
const fixture = fileURLToPath(new URL('./workbuddy-acp-child.fixture.mjs', import.meta.url))
const adapters: WorkBuddyAcpSessionAdapter[] = []
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.close()))
})

function adapter(record: WorkBuddyDesktopSession | null = desktop) {
  const readDesktopSession = vi.fn(() => record)
  const spawnProcess = vi.fn<NativeSessionSpawn>((_program, args, options) =>
    spawnNativeSessionProcess(process.execPath, [fixture, ...args.slice(1)], {
      ...options,
      cwd: process.cwd()
    })
  )
  const instance = new WorkBuddyAcpSessionAdapter({
    readDesktopSession,
    resolveRuntime: async () => runtime,
    spawnProcess,
    requestTimeoutMs: 1000
  })
  adapters.push(instance)
  return { instance, spawnProcess, readDesktopSession }
}

describe('WorkBuddy original desktop launch configuration', () => {
  it('resolves an existing thread workspace from original desktop metadata when the read entry only has its SID', async () => {
    const { instance } = adapter()
    const resumed = await instance.resume({ agent: 'workbuddy', sessionId: desktop.sessionId })
    expect(resumed.runtimeSessionId).toBe(desktop.sessionId)
  })

  it('reuses original desktop session, model and permission arguments unchanged', () => {
    const session = { ...desktop, sessionId: 'native sid ', model: 'custom-local:gateway/model' }
    expect(workBuddyRuntimeLaunch(runtime, {}, session).args).toEqual(
      expect.arrayContaining([
        '--session-id',
        session.sessionId,
        '--model',
        session.model,
        '--permission-mode',
        'plan'
      ])
    )
  })

  it('does not invent configuration when the original metadata has no value', () => {
    const args = workBuddyRuntimeLaunch(
      runtime,
      {},
      { ...desktop, model: null, permissionMode: null }
    ).args
    expect(args).not.toContain('--model')
    expect(args).toEqual(expect.arrayContaining(['--permission-mode', 'bypassPermissions']))
    expect(workBuddyRuntimeLaunch(runtime, {}).args).not.toContain('--session-id')
  })

  it('seeds the original runtime and reconciles saved thought settings through native controls', async () => {
    const { instance, spawnProcess, readDesktopSession } = adapter()
    const binding = { agent: 'workbuddy', sessionId: desktop.sessionId, cwd: desktop.cwd }
    expect((await instance.resume(binding)).runtimeSessionId).toBe(desktop.sessionId)
    const options = (await instance.getSessionControls(binding)).options
    expect(options.find((option) => option.id === 'model')?.kind).toMatchObject({
      currentValue: desktop.model
    })
    expect(options.find((option) => option.id === 'mode')?.kind).toMatchObject({
      currentValue: 'bypassPermissions'
    })
    expect(options.find((option) => option.id === 'thought_level')?.kind).toMatchObject({
      currentValue: desktop.effort
    })
    expect(spawnProcess.mock.calls[0]?.[1]).toEqual(
      expect.arrayContaining([
        '--session-id',
        desktop.sessionId,
        '--model',
        desktop.model,
        '--permission-mode',
        'bypassPermissions'
      ])
    )
    expect(readDesktopSession).toHaveBeenCalledExactlyOnceWith(desktop.sessionId)
  })

  it('preserves an explicit Studio native model selection over the prior saved desktop value', async () => {
    const { instance, spawnProcess } = adapter()
    await instance.resume({
      agent: 'workbuddy',
      sessionId: desktop.sessionId,
      cwd: desktop.cwd,
      model: 'fast-model'
    })
    expect(spawnProcess.mock.calls[0]?.[1]).toEqual(
      expect.arrayContaining(['--model', 'fast-model'])
    )
  })

  it('preserves the existing ACP path when no desktop metadata is present', async () => {
    const { instance, spawnProcess } = adapter(null)
    await instance.resume({ agent: 'workbuddy', sessionId: desktop.sessionId, cwd: desktop.cwd })
    expect(spawnProcess.mock.calls[0]?.[1]).not.toContain('--session-id')
  })

  it.each([
    { ...desktop, sessionId: 'another-session' },
    { ...desktop, cwd: '/another/project' }
  ])('rejects metadata from a different native identity before launch', async (record) => {
    const { instance, spawnProcess } = adapter(record)
    await expect(
      instance.resume({ agent: 'workbuddy', sessionId: desktop.sessionId, cwd: desktop.cwd })
    ).rejects.toThrow('binding_conflict')
    expect(spawnProcess).not.toHaveBeenCalled()
    expect(
      () =>
        new WorkBuddyAcpBridge(
          { agent: 'workbuddy', sessionId: desktop.sessionId, cwd: desktop.cwd },
          runtime,
          {
            desktopSession: record
          },
          () => undefined
        )
    ).toThrow('binding_conflict')
  })
})
