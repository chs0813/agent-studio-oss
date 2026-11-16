import { describe, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/constants'
import { managedAgentNameConflicts } from '../../../shared/managed-agent-name'
import type { ManagedAgentInstance } from '../../../shared/managed-agent-types'
import { ManagedAgentPersistence } from './managed-agent-persistence'

const agent = (id: string, displayName: string): ManagedAgentInstance => ({
  id,
  system: 'codex',
  displayName,
  workspaceId: 'project-1',
  workspacePath: null,
  createdAt: '2026-10-03T00:00:00Z',
  lastOpenedAt: null,
  tabId: null,
  providerSession: { key: 'session_id', id: `session-${id}` }
})

function registry(instances: ManagedAgentInstance[] = []) {
  const state = {
    ...getDefaultPersistedState('/isolated-fixture'),
    managedAgentInstances: instances
  }
  const scheduleSave = vi.fn()
  const flushOrThrow = vi.fn()
  const owner = new ManagedAgentPersistence(state, { scheduleSave, flushOrThrow })
  return { owner, state, scheduleSave, flushOrThrow }
}

describe('main-owned directory name uniqueness', () => {
  it.each([' 林舟 ', 'ＡＬＩＣＥ', 'Alice', 'alice', 'ALICE'])(
    'rejects normalized collisions: %s',
    (name) => {
      const original = agent('a', name.includes('林') ? '林舟' : 'alice')
      const { owner, state, scheduleSave } = registry([original])
      expect(() =>
        owner.upsert({ ...agent('b', name), system: 'grok', workspaceId: 'project-2' })
      ).toThrow('managed_agent_name_conflict')
      expect(state.managedAgentInstances).toEqual([original])
      expect(scheduleSave).not.toHaveBeenCalled()
    }
  )

  it('collapses internal whitespace without rewriting displayed names', () => {
    const { owner } = registry([agent('a', 'Code Helper')])
    expect(() => owner.upsert(agent('b', 'code   helper'))).toThrow('managed_agent_name_conflict')
    expect(owner.getInstances()[0]?.displayName).toBe('Code Helper')
  })

  it('allows distinct names and prevents a conflicting rename through either writer', () => {
    const { owner } = registry([agent('a', '林舟'), agent('b', '知夏')])
    expect(() => owner.update('b', { displayName: '林舟' })).toThrow('managed_agent_name_conflict')
    expect(() => owner.upsert(agent('b', '林舟'))).toThrow('managed_agent_name_conflict')
    expect(owner.getInstances().map((entry) => entry.displayName)).toEqual(['林舟', '知夏'])
  })

  it('renames without changing ID, creation, project or provider/history identity', () => {
    const original = agent('a', '林舟')
    const { owner, state } = registry([original])
    expect(owner.update('a', { displayName: '主控林舟' })).toEqual({
      ...original,
      displayName: '主控林舟'
    })
    const reloaded = new ManagedAgentPersistence(JSON.parse(JSON.stringify(state)), {
      scheduleSave: vi.fn(),
      flushOrThrow: vi.fn()
    })
    expect(reloaded.getInstances()).toEqual([{ ...original, displayName: '主控林舟' }])
    expect(() => reloaded.upsert(agent('b', '主控林舟'))).toThrow('managed_agent_name_conflict')
  })

  it('serializes concurrent IPC-like requests in one synchronous owner with one winner', async () => {
    const { owner, scheduleSave } = registry()
    const outcomes = await Promise.allSettled(
      ['a', 'b', 'c'].map((id) => Promise.resolve().then(() => owner.upsert(agent(id, '同名'))))
    )
    expect(outcomes.filter((entry) => entry.status === 'fulfilled')).toHaveLength(1)
    expect(outcomes.filter((entry) => entry.status === 'rejected')).toHaveLength(2)
    expect(owner.getInstances()).toHaveLength(1)
    expect(scheduleSave).toHaveBeenCalledTimes(1)
  })

  it('preserves and reports legacy duplicates; metadata updates remain usable', () => {
    const originals = [agent('a', 'Alice'), agent('b', 'ＡＬＩＣＥ')]
    const { owner } = registry(originals)
    expect(owner.getInstances()).toEqual(originals)
    expect(managedAgentNameConflicts(owner.getInstances())).toEqual([
      { nameKey: 'alice', agentIds: ['a', 'b'] }
    ])
    expect(owner.update('a', { tabId: 'tab-1' })?.tabId).toBe('tab-1')
    expect(owner.upsert({ ...originals[1], tabId: 'tab-2' }).tabId).toBe('tab-2')
    expect(() => owner.upsert(agent('c', 'alice'))).toThrow('managed_agent_name_conflict')
    owner.update('b', { displayName: 'Bob' })
    expect(managedAgentNameConflicts(owner.getInstances())).toEqual([])
  })

  it('imports all or none, including conflicts within the batch', () => {
    const original = agent('a', '现有')
    const { owner, state, scheduleSave } = registry([original])
    expect(() => owner.importInstances([agent('b', '新成员'), agent('c', '现有')])).toThrow(
      'managed_agent_name_conflict'
    )
    expect(state.managedAgentInstances).toEqual([original])
    expect(() => owner.importInstances([agent('b', '新成员'), agent('c', '新成员')])).toThrow(
      'managed_agent_name_conflict'
    )
    expect(state.managedAgentInstances).toEqual([original])
    expect(scheduleSave).not.toHaveBeenCalled()
    expect(owner.importInstances([agent('b', '新成员'), original])).toEqual([
      original,
      agent('b', '新成员')
    ])
  })

  it('does not let a stale import overwrite a durable binding and rejects cross-system identity substitution', () => {
    const original = agent('a', '现有')
    const { owner } = registry([original])
    expect(owner.importInstances([{ ...original, tabId: 'stale', displayName: '旧名' }])).toEqual([
      original
    ])
    expect(() => owner.importInstances([{ ...original, system: 'grok' }])).toThrow(
      'managed_agent_import_identity_conflict'
    )
  })

  it('rejects oversized names instead of truncating into a different identity', () => {
    const { owner } = registry()
    expect(() => owner.upsert(agent('a', '名'.repeat(81)))).toThrow('invalid_managed_agent_name')
    expect(owner.getInstances()).toEqual([])
  })

  it('rejects contradictory duplicate IDs inside one import without writing', () => {
    const { owner, scheduleSave } = registry()
    expect(() => owner.importInstances([agent('a', '林舟'), agent('a', '知夏')])).toThrow(
      'managed_agent_import_identity_conflict'
    )
    expect(owner.getInstances()).toEqual([])
    expect(scheduleSave).not.toHaveBeenCalled()
  })

  it('rolls back memory when save scheduling itself throws', () => {
    const original = agent('a', '林舟')
    const { owner, scheduleSave, state } = registry([original])
    scheduleSave.mockImplementation(() => {
      throw new Error('save_schedule_failed')
    })
    expect(() => owner.update('a', { displayName: '新名' })).toThrow('save_schedule_failed')
    expect(state.managedAgentInstances).toEqual([original])
  })

  it('rejects capacity overflow without silently evicting older identities', () => {
    const entries = Array.from({ length: 500 }, (_, i) => agent(`a-${i}`, `成员 ${i}`))
    const { owner } = registry(entries)
    expect(() => owner.upsert(agent('overflow', '新成员'))).toThrow('managed_agent_registry_full')
    expect(owner.getInstances()).toEqual(entries)
  })

  it.each(['create', 'rename', 'import'] as const)(
    'rolls back %s on durable write failure and permits a safe retry',
    (operation) => {
      const original = agent('a', '林舟')
      const { owner, state, flushOrThrow } = registry([original])
      const write = () => {
        if (operation === 'create') {
          return owner.upsert(agent('b', '知夏'))
        }
        if (operation === 'rename') {
          return owner.update('a', { displayName: '新名' })
        }
        return owner.importInstances([agent('b', '知夏'), agent('c', '小原')])
      }
      flushOrThrow.mockImplementationOnce(() => {
        throw new Error('disk_write_failed')
      })
      expect(write).toThrow('disk_write_failed')
      expect(state.managedAgentInstances).toEqual([original])
      expect(write).not.toThrow()
      expect(flushOrThrow).toHaveBeenCalledTimes(2)
    }
  )
})
