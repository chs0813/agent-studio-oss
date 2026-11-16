import { describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { getDefaultPersistedState } from '../../../shared/constants'
import {
  MANAGED_AGENT_ROLE_TEMPLATES,
  managedAgentRoleTemplateCapability
} from '../../../shared/managed-agent-role-template-catalog'
import { ManagedAgentPersistence } from './managed-agent-persistence'
import { ManagedAgentDirectoryPersistence } from './managed-agent-directory-persistence'
import {
  resolveManagedAgentRoleContext,
  recordManagedAgentRoleContext
} from '../../native-session/managed-agent-role-context'

function fixture(system = 'codex') {
  const state = getDefaultPersistedState('/isolated-org4')
  const callbacks = { scheduleSave: vi.fn(), flushOrThrow: vi.fn() }
  const agents = new ManagedAgentPersistence(state, callbacks)
  const directory = new ManagedAgentDirectoryPersistence(state, agents, {
    ...callbacks,
    getProjects: () => []
  })
  const instance = {
    id: 'a',
    system,
    displayName: 'a',
    workspaceId: 'folder',
    workspacePath: null,
    createdAt: '2026-10-03T00:00:00Z',
    lastOpenedAt: null,
    tabId: null,
    providerSession: { key: 'session_id', id: 'thread-a' }
  }
  const template = MANAGED_AGENT_ROLE_TEMPLATES[0]
  const selection = {
    templateId: template.id,
    version: template.version,
    contentHash: template.contentHash
  }
  const create = () =>
    directory.createWithProfile({
      instance,
      expectedRevision: 0,
      assignments: [],
      roleTemplate: selection,
      templateCustomization: 'my isolated custom token'
    })
  const store = {
    getManagedAgentInstances: () => agents.getInstances(),
    getManagedAgentDirectory: () => directory.snapshot(),
    recordManagedAgentTemplateApplication: directory.recordTemplateApplication.bind(directory)
  }
  return { state, callbacks, agents, directory, instance, selection, create, store }
}

describe('role templates are instance context, not permissions or global files', () => {
  it('pins attributed content hashes for every built-in job and keeps rollback versions', () => {
    const ids = (group: string) =>
      new Set(MANAGED_AGENT_ROLE_TEMPLATES.filter((t) => t.group === group).map((t) => t.id))
    expect(ids('studio').size).toBe(3)
    expect(ids('edict').size).toBe(12)
    for (const template of MANAGED_AGENT_ROLE_TEMPLATES) {
      expect(createHash('sha256').update(template.content).digest('hex')).toBe(template.contentHash)
      expect(template.source.revision).toHaveLength(40)
      expect(template.source.license).toBe('MIT')
      expect(template.source.notice).toContain(
        template.group === 'edict' ? 'openclaw-sansheng-liubu' : 'AgentLand Contributors'
      )
    }
    expect(
      MANAGED_AGENT_ROLE_TEMPLATES.filter((t) => t.id === 'studio.engineering-implementer')
    ).toHaveLength(2)
  })
  it.each(['codex', 'grok', 'claude', 'hermes', 'openclaw'])(
    'atomically creates and rolls back %s template assignment with the original identity',
    (system) => {
      const f = fixture(system)
      f.callbacks.flushOrThrow.mockImplementationOnce(() => {
        throw new Error('disk_failure')
      })
      expect(f.create).toThrow('disk_failure')
      expect(f.agents.getInstances()).toEqual([])
      expect(f.directory.snapshot().profiles).toEqual([])
      f.create()
      expect(f.directory.snapshot().profiles[0]).toMatchObject({
        roleTemplate: f.selection,
        templateCustomization: 'my isolated custom token'
      })
      expect(f.agents.getInstances()[0]).toMatchObject(f.instance)
      expect(f.directory.snapshot()).not.toHaveProperty('permissions')
    }
  )
  it('refuses unknown versions, changed hashes and unsupported systems without silently saving', () => {
    for (const mutation of [{ version: 'unknown' }, { contentHash: '0'.repeat(64) }]) {
      const f = fixture()
      expect(() =>
        f.directory.createWithProfile({
          instance: f.instance,
          expectedRevision: 0,
          assignments: [],
          roleTemplate: { ...f.selection, ...mutation }
        })
      ).toThrow('role_template_invalid')
      expect(f.agents.getInstances()).toEqual([])
    }
    for (const system of ['opencode']) {
      expect(managedAgentRoleTemplateCapability(system)).toBe('unsupported')
      const f = fixture(system)
      expect(f.create).toThrow()
      expect(f.agents.getInstances()).toEqual([])
    }
  })
  it('applies on each send, keeps customization over update/rollback and preserves old caller fields', () => {
    const f = fixture()
    f.create()
    const binding = { agent: 'codex' as const, sessionId: 'thread-a', managedAgentId: 'a' }
    const before = resolveManagedAgentRoleContext(f.store, binding)
    expect(before?.text).toContain('user-level task guidance')
    expect(before?.text).toContain('my isolated custom token')
    const newer = MANAGED_AGENT_ROLE_TEMPLATES[1]
    f.directory.saveProfile({
      agentId: 'a',
      expectedRevision: 1,
      assignments: [],
      roleTemplate: { templateId: newer.id, version: newer.version, contentHash: newer.contentHash }
    })
    const updated = resolveManagedAgentRoleContext(f.store, binding)
    expect(updated?.template?.version).toBe('1.1.0')
    expect(updated?.text).toContain('my isolated custom token')
    f.directory.saveProfile({
      agentId: 'a',
      expectedRevision: 2,
      assignments: [],
      roleTemplate: f.selection
    })
    expect(resolveManagedAgentRoleContext(f.store, binding)?.contextHash).toBe(before?.contextHash)
    f.directory.saveProfile({ agentId: 'a', expectedRevision: 3, assignments: [] })
    expect(f.directory.snapshot().profiles[0].roleTemplate).toEqual(f.selection)
    expect(() =>
      f.directory.saveProfile({
        agentId: 'a',
        expectedRevision: 3,
        assignments: [],
        roleTemplate: null
      })
    ).toThrow('revision_conflict')
    f.directory.saveProfile({
      agentId: 'a',
      expectedRevision: 4,
      assignments: [],
      roleTemplate: null
    })
    expect(resolveManagedAgentRoleContext(f.store, binding)).toBeNull()
    expect(f.directory.snapshot().profiles[0].templateCustomization).toBe(
      'my isolated custom token'
    )
  })
  it('uses explicit Agent identity and only falls back to an unambiguous legacy session lookup', () => {
    const f = fixture()
    f.create()
    const binding = { agent: 'codex' as const, sessionId: 'thread-a', managedAgentId: 'b' }
    expect(() => resolveManagedAgentRoleContext(f.store, binding)).toThrow('binding_changed')
    f.agents.upsert({ ...f.instance, id: 'b', displayName: 'b' })
    expect(resolveManagedAgentRoleContext(f.store, binding)).toBeNull()
    expect(() =>
      resolveManagedAgentRoleContext(f.store, { agent: 'codex', sessionId: 'thread-a' })
    ).toThrow('ambiguous_binding')
    const g = fixture()
    g.create()
    expect(() =>
      resolveManagedAgentRoleContext(
        { ...g.store, recordManagedAgentTemplateApplication: undefined },
        { ...binding, managedAgentId: 'a' }
      )
    ).toThrow('recording_unavailable')
  })
  it.each(['codex', 'grok'] as const)(
    'shares one %s profile across private and Room sessions and records each real session',
    (system) => {
      const f = fixture(system)
      f.create()
      const privateBinding = { agent: system, sessionId: 'thread-a', managedAgentId: 'a' }
      const roomBinding = { ...privateBinding, sessionId: 'dedicated-room-a' }
      const context = resolveManagedAgentRoleContext(f.store, privateBinding)
      expect(resolveManagedAgentRoleContext(f.store, roomBinding)).toEqual(context)
      recordManagedAgentRoleContext(f.store, privateBinding, context, 'private-turn')
      recordManagedAgentRoleContext(f.store, roomBinding, context, 'room-turn')
      expect(f.directory.snapshot().profiles).toHaveLength(1)
      expect(
        f.directory.snapshot().profiles[0].templateApplications?.map((entry) => entry.sessionId)
      ).toEqual(['thread-a', 'dedicated-room-a'])
      expect(f.agents.getInstances()[0].providerSession?.id).toBe('thread-a')
      expect(f.directory.snapshot().profiles[0].roleTemplate).toEqual(f.selection)
    }
  )
  it.each(['codex', 'grok'] as const)(
    'records exact %s turn metadata, is idempotent, rolls back disk failure and survives store reload',
    (system) => {
      const f = fixture(system)
      f.create()
      const binding = { agent: system, sessionId: 'thread-a', managedAgentId: 'a' }
      const context = resolveManagedAgentRoleContext(f.store, binding)
      const evidence = system === 'grok' ? 'native-completed' : 'provider-accepted'
      f.callbacks.flushOrThrow.mockImplementationOnce(() => {
        throw new Error('disk_failure')
      })
      expect(() =>
        recordManagedAgentRoleContext(f.store, binding, context, 'turn-1', evidence)
      ).toThrow('disk_failure')
      expect(f.directory.snapshot().profiles[0].templateApplications).toBeUndefined()
      recordManagedAgentRoleContext(f.store, binding, context, 'turn-1', evidence)
      recordManagedAgentRoleContext(f.store, binding, context, 'turn-1', evidence)
      const profile = f.directory.snapshot().profiles[0]
      expect(profile.revision).toBe(1)
      expect(profile.templateApplications).toHaveLength(1)
      expect(profile.templateApplications?.[0]).toMatchObject({
        ...f.selection,
        contextHash: context?.contextHash,
        sessionId: 'thread-a',
        turnId: 'turn-1',
        mode: 'per-turn-context',
        evidence
      })
      const reloadedState = structuredClone(f.state)
      const agents = new ManagedAgentPersistence(reloadedState, f.callbacks)
      const directory = new ManagedAgentDirectoryPersistence(reloadedState, agents, {
        ...f.callbacks,
        getProjects: () => []
      })
      expect(directory.snapshot()).toEqual(f.directory.snapshot())
    }
  )
})
