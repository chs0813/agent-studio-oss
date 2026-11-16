import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { N8nNativeHost } from '../workflow-n8n/n8n-native-host'
import { acquireN8nProcessRuntime } from './n8n-process-runtime'
import { installFakeAppEnvironment } from '../../../config/scripts/vitest-host-ports-setup'

const state = vi.hoisted(() => ({ directory: '', pending: false, running: false }))
const connectionId = '00000000-0000-4000-8000-000000000001'
vi.mock('electron', () => ({
  app: {
    getPath: () => state.directory,
    getName: () => 'studio-test',
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    on: () => {},
    once: () => {},
    whenReady: () => Promise.resolve()
  },
  safeStorage: { isEncryptionAvailable: () => false },
  ipcMain: { on: () => {}, handle: () => {} },
  BrowserWindow: { getAllWindows: () => [] }
}))
vi.mock('../ipc/native-chat-session-adapters', () => ({ nativeSessionAdapters: new Map() }))
vi.mock('../native-chat/native-chat-message-queue-runtime', () => ({
  acquireNativeChatMessageQueue: () => ({ hasPendingManagedRequests: () => state.pending })
}))

const { Store } = await import('../persistence/loading-store/store')
const stores: InstanceType<typeof Store>[] = []
beforeEach(() => {
  state.directory = mkdtempSync(join(tmpdir(), 'studio-callback-demand-'))
  state.pending = false
  state.running = false
  installFakeAppEnvironment({ getPath: () => state.directory })
})
afterEach(async () => {
  for (const store of stores.splice(0)) {
    await store.flushPendingOrThrowAsync()
  }
  vi.restoreAllMocks()
  rmSync(state.directory, { recursive: true, force: true })
})
function fixture(enabled = true) {
  const store = new Store({ dataFile: join(state.directory, 'state.json') })
  stores.push(store)
  store.updateSettings({ n8nNativeHost: { enabled, port: 0, connectionId } })
  const original = N8nNativeHost.prototype.status
  vi.spyOn(N8nNativeHost.prototype, 'status').mockImplementation(function (this: N8nNativeHost) {
    return {
      ...original.call(this),
      running: state.running,
      connectionId: state.running ? connectionId : null
    }
  })
  const apply = vi.spyOn(N8nNativeHost.prototype, 'apply').mockImplementation(async (settings) => {
    state.running = settings.enabled
    return settings
  })
  const request = vi
    .fn<typeof fetch>()
    .mockRejectedValue(new Error('network must stay disabled in this fixture'))
  return { store, apply, request }
}

it('does not activate the callback on idle acquisition even when saved configuration is enabled', async () => {
  const f = fixture()
  const owner = acquireN8nProcessRuntime(f.store, null, f.request)
  expect(acquireN8nProcessRuntime(f.store, null, f.request)).toBe(owner)
  await owner.ready
  expect(f.apply).not.toHaveBeenCalled()
  expect(f.request).not.toHaveBeenCalled()
  expect(owner.host.status().running).toBe(false)
})

it('restores unfinished original queue work on the same process host once', async () => {
  const f = fixture()
  state.pending = true
  const owner = acquireN8nProcessRuntime(f.store, null, f.request)
  await owner.ready
  await owner.host.ensureCallbackReady()
  expect(acquireN8nProcessRuntime(f.store, null, f.request)).toBe(owner)
  expect(f.apply).toHaveBeenCalledTimes(1)
  expect(f.request).not.toHaveBeenCalled()
})

it('keeps an explicitly disabled callback stopped during unfinished-work recovery', async () => {
  const f = fixture(false)
  state.pending = true
  const owner = acquireN8nProcessRuntime(f.store, null, f.request)
  await owner.ready
  expect(f.apply).not.toHaveBeenCalled()
})
