import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import {
  hydrateManagedAgentInstances,
  readManagedAgentInstances,
  updateManagedAgentInstance
} from './managed-agent-registry'

const legacyKey = 'orca.managed-agent-registry.v1'
const agent = (id: string, displayName: string): ManagedAgentInstance => ({
  id,
  displayName,
  system: 'codex',
  workspaceId: 'project-1',
  workspacePath: null,
  createdAt: '2026-10-03T00:00:00Z',
  lastOpenedAt: null,
  tabId: null
})

describe('legacy managed directory atomic import', () => {
  beforeEach(async () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => null }, dispatchEvent: vi.fn() })
    await hydrateManagedAgentInstances()
  })

  function environment(durable: ManagedAgentInstance[], legacy: ManagedAgentInstance[]) {
    const storage = new Map([[legacyKey, JSON.stringify(legacy)]])
    const api = {
      list: vi.fn(async () => durable),
      import: vi.fn(async () => [...durable, ...legacy]),
      upsert: vi.fn()
    }
    vi.stubGlobal('window', {
      api: { managedAgents: api },
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        removeItem: (key: string) => storage.delete(key)
      },
      dispatchEvent: vi.fn()
    })
    return { storage, api }
  }

  it('imports remaining legacy identities even when the durable directory is not empty', async () => {
    const existing = agent('a', '林舟')
    const old = agent('b', '知夏')
    const { api, storage } = environment([existing], [old])
    expect(await hydrateManagedAgentInstances()).toEqual([existing, old])
    expect(api.import).toHaveBeenCalledExactlyOnceWith([old])
    expect(api.upsert).not.toHaveBeenCalled()
    expect(storage.has(legacyKey)).toBe(false)
  })

  it('retains the complete legacy source after conflicts and retries without data loss', async () => {
    const existing = agent('a', '林舟')
    const old = agent('b', '林舟')
    const { api, storage } = environment([existing], [old])
    api.import.mockRejectedValue(new Error('managed_agent_name_conflict'))
    await expect(hydrateManagedAgentInstances()).rejects.toThrow('managed_agent_name_conflict')
    expect(readManagedAgentInstances()).toEqual([existing])
    expect(JSON.parse(storage.get(legacyKey) ?? 'null')).toEqual([old])
    await expect(hydrateManagedAgentInstances()).rejects.toThrow('managed_agent_name_conflict')
    expect(api.import).toHaveBeenCalledTimes(2)
    expect(storage.has(legacyKey)).toBe(true)
  })

  it('fails closed against an older main surface without falling back to sequential import', async () => {
    const { api, storage } = environment([], [agent('a', '林舟')])
    vi.stubGlobal('window', {
      api: { managedAgents: { list: api.list, upsert: api.upsert } },
      localStorage: { getItem: (key: string) => storage.get(key) ?? null },
      dispatchEvent: vi.fn()
    })
    await expect(hydrateManagedAgentInstances()).rejects.toThrow('managed_agent_import_unavailable')
    expect(storage.has(legacyKey)).toBe(true)
    expect(api.upsert).not.toHaveBeenCalled()
  })

  it('keeps legacy data until main acknowledges durability, including failed disk writes', async () => {
    const old = agent('a', '林舟')
    const { api, storage } = environment([], [old])
    let rejectImport: (error: Error) => void = () => {}
    api.import.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectImport = reject
        })
    )
    const pending = hydrateManagedAgentInstances()
    await vi.waitFor(() => expect(api.import).toHaveBeenCalledOnce())
    expect(storage.has(legacyKey)).toBe(true)
    rejectImport(new Error('disk_write_failed'))
    await expect(pending).rejects.toThrow('disk_write_failed')
    expect(storage.has(legacyKey)).toBe(true)
    expect(readManagedAgentInstances()).toEqual([])
    expect(await hydrateManagedAgentInstances()).toEqual([old])
    expect(storage.has(legacyKey)).toBe(false)
  })

  it('rejects rename when the main identity disappears instead of reporting a saved name', async () => {
    const existing = agent('a', '林舟')
    const { api, storage } = environment([existing], [])
    vi.stubGlobal('window', {
      api: { managedAgents: { ...api, update: vi.fn(async () => null) } },
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        removeItem: (key: string) => storage.delete(key)
      },
      dispatchEvent: vi.fn()
    })
    await hydrateManagedAgentInstances()
    await expect(updateManagedAgentInstance('a', { displayName: '新名' })).rejects.toThrow(
      'managed_agent_instance_not_found'
    )
    expect(readManagedAgentInstances()).toEqual([existing])
  })
})
