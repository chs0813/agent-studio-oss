import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../shared/constants'
import type { GlobalSettings } from '../../shared/global-settings-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { setSecretStore, _resetSecretStoreForTests } from '../../shared/secret-store'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { registerN8nNativeHostHandlers } from './n8n-native-host'

const { handlers, path, saveDialog } = vi.hoisted(() => ({
  handlers: new Map<string, (event: undefined, input: unknown) => unknown>(),
  path: { value: '' },
  saveDialog: vi.fn(async (): Promise<{ canceled: boolean; filePath?: string }> => ({
    canceled: true
  }))
}))
vi.mock('electron', () => ({
  app: { once: vi.fn() },
  dialog: { showSaveDialog: saveDialog },
  ipcMain: {
    handle: (key: string, handler: (event: undefined, input: unknown) => unknown) =>
      handlers.set(key, handler)
  }
}))
vi.mock('../persistence/loading-store/user-data-path', () => ({
  getCanonicalUserDataPath: () => path.value
}))
const cleanups: (() => void | Promise<void>)[] = []
afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()?.()
  }
  handlers.clear()
  saveDialog.mockReset().mockResolvedValue({ canceled: true })
  _resetSecretStoreForTests()
})

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'studio-n8n-ipc-'))
  path.value = directory
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }))
  setSecretStore({
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    encryptString: (value) => Buffer.from(value.split('').toReversed().join('')),
    decryptString: (value) => value.toString().split('').toReversed().join('')
  })
  let settings = getDefaultPersistedState(directory).settings
  const agent: ManagedAgentInstance = {
    id: 'stable',
    system: 'grok',
    displayName: 'Stable',
    workspaceId: 'global-floating-terminal',
    workspacePath: directory,
    createdAt: '2026-10-06',
    lastOpenedAt: null,
    tabId: 'tab',
    providerSession: { key: 'conversation_id', id: 'session' }
  }
  const store = {
    getSettings: () => settings,
    updateSettings: (updates: Partial<GlobalSettings>) => {
      settings = { ...settings, ...updates }
      return settings
    },
    getManagedAgentInstances: () => [agent]
  }
  const adapter: NativeSessionAdapter = {
    capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
    resume: async () => ({ runtimeSessionId: 'runtime', messages: [] }),
    send: vi.fn(async () => ({ turnId: 'turn' })),
    abort: async () => {},
    onEvent: () => () => {},
    close: async () => {}
  }
  const adapters = new Map([['grok', adapter]])
  const queue = new NativeChatMessageQueue({
    databasePath: join(directory, 'queue.sqlite'),
    adapters
  })
  cleanups.push(() => queue.close())
  const host = registerN8nNativeHostHandlers(store, queue, adapters)
  cleanups.push(() => host.stop())
  return { directory, store, queue, adapters, host }
}

async function invoke(channel: string, input?: unknown) {
  const handler = handlers.get(`n8nNativeHost:${channel}`)
  if (!handler) {
    throw new Error('test IPC not registered')
  }
  return handler(undefined, input)
}

describe('n8n native host product IPC', () => {
  it('stays inert by default, persists configuration, and exports credentials only to a chosen file', async () => {
    const f = fixture()
    expect(await invoke('getStatus')).toMatchObject({ running: false, settings: null })
    expect(existsSync(join(f.directory, 'integrations/n8n'))).toBe(false)
    await invoke('configure', { enabled: true, port: 0 })
    const configured = f.store.getSettings().n8nNativeHost
    expect(configured?.port).toBeGreaterThan(0)
    expect(await invoke('exportCredential')).toEqual({ written: false })
    const exportPath = join(f.directory, 'credential-export.json')
    saveDialog.mockResolvedValue({ canceled: false, filePath: exportPath })
    const result = await invoke('exportCredential')
    expect(result).toEqual({ written: true, path: exportPath })
    const credentials = JSON.parse(readFileSync(exportPath, 'utf8'))
    expect(credentials[0].type).toBe('httpHeaderAuth')
    expect(JSON.stringify(await invoke('getStatus'))).not.toContain(credentials[0].data.value)
    const stopped = await invoke('stop')
    expect(stopped).toMatchObject({ running: false })
    expect(f.store.getSettings().n8nNativeHost?.connectionId).toBe(configured?.connectionId)
  })

  it('keeps an enabled listener cold until needed and reuses its original credentials', async () => {
    const f = fixture()
    await invoke('configure', { enabled: true, port: 0 })
    const initial = f.host.status()
    const credential = f.host.credentialForN8n()
    await f.host.stop()
    handlers.clear()
    const next = registerN8nNativeHostHandlers(f.store, f.queue, f.adapters)
    cleanups.push(() => next.stop())
    expect(next.status().running).toBe(false)
    expect(() => next.credentialForN8n()).toThrow('n8n_native_host_not_running')
    await next.ensureCallbackReady()
    expect(next.status().running).toBe(true)
    expect(next.status().bridgeUrl).toBe(initial.bridgeUrl)
    expect(next.credentialForN8n()).toEqual(credential)
  })

  it('rejects renderer attempts to override the connection identity or remote listener address', async () => {
    const f = fixture()
    for (const extra of [{ connectionId: 'foreign' }, { host: '0.0.0.0' }]) {
      await expect(invoke('configure', { enabled: true, port: 0, ...extra })).rejects.toThrow()
    }
    expect(f.store.getSettings().n8nNativeHost).toBeUndefined()
    expect(f.host.status().running).toBe(false)
  })
})
