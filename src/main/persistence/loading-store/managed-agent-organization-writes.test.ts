import { describe, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/constants'
import type { ManagedAgentOrganizationRelation } from '../../../shared/managed-agent-organization-types'
import { isManagedAgentSystem } from '../../../shared/managed-agent-types'
import { ManagedAgentPersistence } from './managed-agent-persistence'
import { ManagedAgentDirectoryPersistence } from './managed-agent-directory-persistence'

function fixture() {
  const state = getDefaultPersistedState('/isolated-org3-fixture')
  const callbacks = { scheduleSave: vi.fn(), flushOrThrow: vi.fn() }
  const agents = new ManagedAgentPersistence(state, callbacks)
  const directory = new ManagedAgentDirectoryPersistence(state, agents, {
    ...callbacks,
    getProjects: () => [{ id: 'project', displayName: 'Studio' }]
  })
  for (const id of ['a', 'b', 'c', 'outside']) {
    agents.upsert({
      id,
      displayName: id,
      system: id === 'b' ? 'grok' : 'codex',
      workspaceId: 'execution-not-project',
      workspacePath: null,
      createdAt: '2026-10-03T00:00:00Z',
      lastOpenedAt: null,
      tabId: null
    })
    if (id !== 'outside') {
      directory.saveProfile({
        agentId: id,
        expectedRevision: 0,
        assignments: [{ projectId: 'project', roleIds: [], responsibilities: '' }]
      })
    }
  }
  const save = (
    relations: ManagedAgentOrganizationRelation[],
    positions = [{ agentId: 'a', x: 20, y: 40 }]
  ) =>
    directory.saveOrganization({
      projectId: 'project',
      expectedRevision: directory.snapshot().revision,
      positions,
      relations
    })
  return { state, callbacks, agents, directory, save }
}
const report = (
  sourceAgentId: string,
  targetAgentId: string,
  id = `${sourceAgentId}-${targetAgentId}`
): ManagedAgentOrganizationRelation => ({
  id,
  kind: 'reports-to',
  sourceAgentId,
  targetAgentId,
  active: true
})

describe('organization writes are durable metadata, not authority', () => {
  it('keeps native identities and workspace unchanged and persists after reload', () => {
    const f = fixture()
    const before = f.agents.getInstances()
    const snapshot = f.save([report('a', 'b'), { ...report('b', 'c'), kind: 'collaborates-with' }])
    const copied = structuredClone(f.state)
    const restored = new ManagedAgentDirectoryPersistence(
      copied,
      new ManagedAgentPersistence(copied, f.callbacks),
      { ...f.callbacks, getProjects: () => snapshot.projects }
    )
    expect(restored.snapshot()).toEqual(snapshot)
    expect(f.agents.getInstances()).toEqual(before)
    expect(snapshot).not.toHaveProperty('permissions')
    expect(snapshot.organizationViews?.[0].positions[0].x).toBe(20)
  })

  it('rejects self management, long cycles, multiple managers and duplicate collaboration', () => {
    const f = fixture()
    const before = f.directory.snapshot()
    for (const [relations, error] of [
      [[report('a', 'a')], 'self_relation'],
      [[report('a', 'b'), report('b', 'c'), report('c', 'a')], 'management_cycle'],
      [[report('a', 'b'), report('a', 'c')], 'multiple_managers'],
      [
        [
          { ...report('a', 'b'), kind: 'collaborates-with' as const },
          { ...report('b', 'a'), kind: 'collaborates-with' as const }
        ],
        'duplicate_relation'
      ]
    ] as const) {
      expect(() => f.save([...relations])).toThrow(error)
      expect(f.directory.snapshot()).toEqual(before)
    }
  })

  it('rejects invalid project/member/layout/authority inputs without committing', () => {
    const f = fixture()
    const before = f.directory.snapshot()
    const input = {
      projectId: 'project',
      expectedRevision: before.revision,
      positions: [],
      relations: []
    }
    for (const patch of [
      { projectId: 'execution-not-project' },
      { positions: [{ agentId: 'outside', x: 0, y: 0 }] },
      { positions: [{ agentId: 'a', x: Infinity, y: 0 }] },
      {
        positions: [
          { agentId: 'a', x: 0, y: 0 },
          { agentId: 'a', x: 1, y: 1 }
        ]
      },
      { relations: [report('a', 'outside')] },
      { relations: [report('a', 'missing')] },
      { permissions: ['publish'] }
    ]) {
      expect(() => f.directory.saveOrganization({ ...input, ...patch })).toThrow()
      expect(f.directory.snapshot()).toEqual(before)
    }
  })

  it('refuses stale writes and rolls back disk failures before acknowledgement', () => {
    const f = fixture()
    const before = f.directory.snapshot()
    f.callbacks.flushOrThrow.mockImplementationOnce(() => {
      throw new Error('disk_failed')
    })
    expect(() => f.save([report('a', 'b')])).toThrow('disk_failed')
    expect(f.directory.snapshot()).toEqual(before)
    f.save([report('a', 'b')])
    expect(() =>
      f.directory.saveOrganization({
        projectId: 'project',
        expectedRevision: before.revision,
        positions: [],
        relations: []
      })
    ).toThrow('revision_conflict')
  })

  it('requires active reference release before membership removal and retains retired links', () => {
    const f = fixture()
    f.save([report('a', 'b')])
    const move = () =>
      f.directory.saveProfile({ agentId: 'a', expectedRevision: 1, assignments: [] })
    expect(move).toThrow('reference_in_use')
    f.save([])
    expect(f.directory.snapshot().organizationViews?.[0].relations).toEqual([
      { ...report('a', 'b'), active: false }
    ])
    move()
    expect(() => f.save([report('a', 'b')], [])).toThrow('member_not_found')
  })

  it('cannot retarget an existing historical relationship ID', () => {
    const f = fixture()
    f.save([report('a', 'b', 'stable-link')])
    const before = f.directory.snapshot()
    expect(() => f.save([report('a', 'c', 'stable-link')])).toThrow('identity_changed')
    expect(f.directory.snapshot()).toEqual(before)
  })

  it('preserves the existing five managed systems and does not invent OpenCode support', () => {
    const f = fixture()
    for (const system of ['claude', 'codex', 'grok', 'hermes', 'openclaw'] as const) {
      f.agents.upsert({
        id: system,
        displayName: system,
        system,
        workspaceId: `remote-folder-${system}`,
        workspacePath: null,
        createdAt: '2026-10-03T00:00:00Z',
        lastOpenedAt: null,
        tabId: null
      })
    }
    const before = f.agents.getInstances()
    f.directory.saveOrganization({
      projectId: null,
      expectedRevision: f.directory.snapshot().revision,
      positions: [{ agentId: 'claude', x: 1, y: 2 }],
      relations: [report('codex', 'hermes')]
    })
    expect(f.agents.getInstances()).toEqual(before)
    expect(isManagedAgentSystem('opencode')).toBe(false)
  })

  it('fails closed on corrupt saved relationship cycles without rewriting the stored document', () => {
    const f = fixture()
    const current = f.directory.snapshot()
    f.state.studioDirectoryGovernance = {
      schemaVersion: current.schemaVersion,
      revision: current.revision,
      roles: current.roles,
      profiles: current.profiles,
      organizationViews: [
        { projectId: 'project', positions: [], relations: [report('a', 'b'), report('b', 'a')] }
      ]
    }
    const before = structuredClone(f.state.studioDirectoryGovernance)
    expect(() => f.directory.snapshot()).toThrow('management_cycle')
    expect(f.state.studioDirectoryGovernance).toEqual(before)
  })
})
