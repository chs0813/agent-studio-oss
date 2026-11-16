import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../../shared/managed-agent-types'

vi.mock('electron', () => ({
  app: {
    getPath: () => tmpdir(),
    getName: () => 'studio-test',
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    on: () => {},
    whenReady: () => Promise.resolve()
  },
  safeStorage: { isEncryptionAvailable: () => false },
  ipcMain: { on: () => {}, handle: () => {} },
  BrowserWindow: { getAllWindows: () => [] }
}))

const { Store } = await import('./store')
const stores: InstanceType<typeof Store>[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const store of stores.splice(0)) {
    store.flush()
  }
})
function open(dataFile: string) {
  const store = new Store({ dataFile })
  stores.push(store)
  return store
}
function agent(id: string, displayName: string): ManagedAgentInstance {
  return {
    id,
    displayName,
    system: 'codex',
    workspaceId: 'isolated-folder',
    workspacePath: null,
    createdAt: '2026-10-03T00:00:00Z',
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: `session-${id}` }
  }
}

describe('managed Agent task admission lifecycle', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    'persists disable and re-enable for %s without replacing identity or assignments',
    (system) => {
      const dataFile = join(mkdtempSync(join(tmpdir(), 'studio-disabled-')), 'state.json')
      const store = open(dataFile)
      const original: ManagedAgentInstance = {
        ...agent('existing', 'Existing'),
        system,
        ...(system === 'codex' ? { codexSandboxMode: 'read-only' } : {})
      }
      store.createManagedAgentWithProfile({
        instance: original,
        expectedRevision: 0,
        assignments: [
          { projectId: null, roleIds: ['studio-role-controller'], responsibilities: 'Review' }
        ]
      })
      const directory = store.getManagedAgentDirectory()
      store.updateManagedAgentInstance(original.id, { disabled: true })
      const restarted = open(dataFile)
      expect(restarted.getManagedAgentInstances()).toEqual([{ ...original, disabled: true }])
      restarted.upsertManagedAgentInstance({ ...original, lastOpenedAt: '2026-10-14' })
      expect(open(dataFile).getManagedAgentInstances()[0]?.disabled).toBe(true)
      restarted.upsertManagedAgentInstance({
        ...original,
        disabled: false,
        lastOpenedAt: '2026-10-14'
      })
      expect(open(dataFile).getManagedAgentInstances()[0]?.disabled).toBe(true)
      restarted.updateManagedAgentInstance(original.id, { disabled: false })
      expect(open(dataFile).getManagedAgentInstances()).toEqual([
        { ...original, lastOpenedAt: '2026-10-14', disabled: false }
      ])
      restarted.upsertManagedAgentInstance({
        ...original,
        disabled: true,
        lastOpenedAt: '2026-10-14'
      })
      expect(open(dataFile).getManagedAgentInstances()[0]?.disabled).toBe(false)
      expect(restarted.getManagedAgentDirectory()).toEqual(directory)
    }
  )
  it('rejects invalid lifecycle values at update and import boundaries', () => {
    const store = open(join(mkdtempSync(join(tmpdir(), 'studio-disabled-')), 'state.json'))
    const original = agent('existing', 'Existing')
    store.upsertManagedAgentInstance(original)
    expect(() => store.updateManagedAgentInstance(original.id, { disabled: 'yes' })).toThrow()
    expect(() => store.importManagedAgentInstances([{ ...original, disabled: 'yes' }])).toThrow()
    expect(store.getManagedAgentInstances()).toEqual([original])
  })

  it('drops a legacy Studio-stored Grok model while keeping the Agent identity', () => {
    const dataFile = join(mkdtempSync(join(tmpdir(), 'studio-legacy-model-')), 'state.json')
    const store = open(dataFile)
    const legacy = Object.assign(
      { ...agent('legacy-grok', 'Legacy Grok'), system: 'grok' as const },
      { launchModel: 'agent-gateway-auto' }
    )
    store.upsertManagedAgentInstance(legacy)
    store.flush()
    const [loaded] = open(dataFile).getManagedAgentInstances()
    expect(loaded).toMatchObject({ id: 'legacy-grok', system: 'grok' })
    expect(loaded).not.toHaveProperty('launchModel')
  })
})
