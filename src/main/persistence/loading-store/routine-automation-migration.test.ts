import { describe, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/constants'
import { emptyDirectoryGovernance } from '../../../shared/managed-agent-directory-types'
import { ManagedAgentPersistence } from './managed-agent-persistence'
import { ManagedAgentDirectoryPersistence } from './managed-agent-directory-persistence'

const routine = {
  id: 'weekly',
  title: 'Weekly',
  goal: 'Inspect',
  schedule: '0 9 * * 1',
  review: 'manual' as const,
  enabled: true,
  createdAt: 1000
}
const unit = {
  id: 'team',
  name: 'Team',
  parentId: null,
  kind: 'group' as const,
  projectId: null,
  routines: [routine]
}

function fixture() {
  const state = getDefaultPersistedState('/isolated-routines')
  state.studioDirectoryGovernance = { ...emptyDirectoryGovernance(), organizationUnits: [unit] }
  const callbacks = {
    scheduleSave: vi.fn(),
    flushOrThrow: vi.fn(),
    getProjects: () => state.projects
  }
  const agents = new ManagedAgentPersistence(state, callbacks)
  return {
    state,
    callbacks,
    open: () => new ManagedAgentDirectoryPersistence(state, agents, callbacks)
  }
}

describe('department routine automation ownership', () => {
  it('keeps a business Project binding on the original department without inventing a same-id repo', () => {
    const f = fixture()
    f.state.projects = [
      {
        id: 'business',
        displayName: 'Business',
        badgeColor: 'blue',
        sourceRepoIds: [],
        createdAt: 0,
        updatedAt: 0
      }
    ]
    f.state.studioDirectoryGovernance = {
      ...emptyDirectoryGovernance(),
      organizationUnits: [
        { id: 'root', name: 'Root', kind: 'group', parentId: null },
        { ...unit, kind: 'department', parentId: 'root', projectId: 'business' }
      ]
    }
    const directory = f.open()
    expect(directory.snapshot().organizationUnits?.[1]).toMatchObject({
      projectId: 'business',
      routines: [routine]
    })
    expect(f.state.automations[0]).toMatchObject({
      projectId: '',
      executionTargetType: 'local',
      schedulerOwner: 'local_host_service'
    })
    expect(f.state.repos).toEqual([])
  })
  it('migrates once and projects original identity from automation without retaining a directory writer', () => {
    const f = fixture()
    const directory = f.open()
    expect(f.state.automations).toHaveLength(1)
    expect(f.state.studioDirectoryGovernance?.organizationUnits?.[0].routines).toBeUndefined()
    expect(directory.snapshot().organizationUnits?.[0].routines).toEqual([
      { ...routine, timezone: f.state.automations[0].timezone }
    ])
    const id = f.state.automations[0].id
    f.open()
    expect(f.state.automations.map((entry) => entry.id)).toEqual([id])
  })

  it('rolls the migration back when the original flush fails', () => {
    const f = fixture()
    f.callbacks.flushOrThrow.mockImplementation(() => {
      throw new Error('disk')
    })
    expect(f.open).toThrow('disk')
    expect(f.state.automations).toEqual([])
    expect(f.state.studioDirectoryGovernance?.organizationUnits?.[0].routines).toEqual([routine])
  })

  it('persists an explicit Taipei zone and updates the same original automation when its zone changes', () => {
    vi.useFakeTimers()
    vi.setSystemTime('2026-11-01T16:00:00.000Z')
    try {
      const f = fixture()
      f.state.studioDirectoryGovernance = {
        ...emptyDirectoryGovernance(),
        organizationUnits: [{ ...unit, routines: [{ ...routine, timezone: 'Asia/Taipei' }] }]
      }
      const directory = f.open()
      const initial = f.state.automations[0]
      expect(initial.timezone).toBe('Asia/Taipei')
      expect(initial.nextRunAt).toBe(Date.parse('1970-01-05T01:00:00.000Z'))
      const current = directory.snapshot()
      directory.saveStructure({
        expectedRevision: current.revision,
        organizationUnits: current.organizationUnits?.map((entry) => ({
          ...entry,
          routines: entry.routines?.map((value) => ({ ...value, timezone: 'UTC' }))
        })),
        roles: current.roles,
        structurePositions: current.structurePositions ?? [],
        appointments: []
      })
      expect(f.state.automations).toHaveLength(1)
      expect(f.state.automations[0].id).toBe(initial.id)
      expect(f.state.automations[0].timezone).toBe('UTC')
      expect(f.state.automations[0].nextRunAt).toBe(Date.parse('2026-11-02T09:00:00.000Z'))
      expect(directory.snapshot().organizationUnits?.[0].routines?.[0].timezone).toBe('UTC')
    } finally {
      vi.useRealTimers()
    }
  })
})
