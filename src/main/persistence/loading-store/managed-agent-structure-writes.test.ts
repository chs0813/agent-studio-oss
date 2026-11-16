import { describe, expect, it } from 'vitest'
import { emptyDirectoryGovernance } from '../../../shared/managed-agent-directory-types'
import { prepareStructureWrite } from './managed-agent-structure-writes'

const agents = [
  { id: 'claude', system: 'claude' },
  { id: 'codex', system: 'codex' }
]
const units = [
  { id: 'group', name: '集团', kind: 'group', parentId: null },
  { id: 'engineering', name: '研发', kind: 'department', parentId: 'group' }
]
const role = {
  id: 'engineer',
  name: '开发',
  responsibilities: '交付',
  organizationUnitId: 'engineering',
  managerRoleId: null,
  primaryAgentId: 'claude'
}
function request() {
  return {
    expectedRevision: 0,
    organizationUnits: units,
    roles: [...emptyDirectoryGovernance().roles, role],
    structurePositions: [],
    appointments: [{ roleId: 'engineer', projectId: null, agentIds: ['claude', 'codex'] }]
  }
}

describe('organization structure and appointments share the directory owner', () => {
  it('creates a vacant organization without native Agents', () => {
    const next = prepareStructureWrite(
      { ...request(), roles: [], appointments: [] },
      emptyDirectoryGovernance(),
      [],
      []
    )
    expect(next.organizationUnits).toEqual(units)
    expect(next.revision).toBe(1)
    expect(next.profiles).toEqual([])
  })

  it('appoints existing identities atomically without rewriting native configuration', () => {
    const current = emptyDirectoryGovernance()
    current.profiles = [
      {
        agentId: 'claude',
        revision: 4,
        assignments: [
          { projectId: 'business', roleIds: ['studio-role-reviewer'], responsibilities: '项目复核' }
        ],
        templateCustomization: '保留模板'
      }
    ]
    const next = prepareStructureWrite(request(), current, agents, [{ id: 'business' }])
    expect(next.profiles.find((entry) => entry.agentId === 'claude')).toMatchObject({
      revision: 5,
      templateCustomization: '保留模板',
      assignments: [
        current.profiles[0].assignments[0],
        { projectId: null, roleIds: ['engineer'], responsibilities: '' }
      ]
    })
    expect(current.profiles[0].revision).toBe(4)
    expect(agents).toEqual([
      { id: 'claude', system: 'claude' },
      { id: 'codex', system: 'codex' }
    ])
  })

  it.each([
    ['stale writer', () => ({ ...request(), expectedRevision: 1 }), 'revision_conflict'],
    [
      'unit cycle',
      () => ({
        ...request(),
        organizationUnits: units.map((unit) => ({ ...unit, parentId: unit.id }))
      }),
      'unit_cycle'
    ],
    [
      'unknown unit',
      () => ({ ...request(), roles: [{ ...role, organizationUnitId: 'missing' }] }),
      'unit_not_found'
    ],
    [
      'unknown primary',
      () => ({ ...request(), roles: [{ ...role, primaryAgentId: 'missing' }] }),
      'primary_not_appointed'
    ],
    [
      'unknown candidate',
      () => ({
        ...request(),
        appointments: [{ roleId: 'engineer', projectId: null, agentIds: ['missing'] }]
      }),
      'agent_not_found'
    ],
    [
      'duplicate unit',
      () => ({ ...request(), organizationUnits: [...units, units[0]] }),
      'unit_duplicate'
    ],
    [
      'manager cycle',
      () => ({ ...request(), roles: [{ ...role, managerRoleId: role.id }] }),
      'role_cycle'
    ]
  ])('rejects %s without changing the original', (_label, value, error) => {
    const current = emptyDirectoryGovernance()
    expect(() => prepareStructureWrite(value(), current, agents, [])).toThrow(error)
    expect(current).toEqual(emptyDirectoryGovernance())
  })

  it('preserves legacy person relations and rejects deletion of an appointed role', () => {
    const current = emptyDirectoryGovernance()
    current.profiles = [
      {
        agentId: 'claude',
        revision: 1,
        assignments: [{ projectId: null, roleIds: ['studio-role-reviewer'], responsibilities: '' }]
      }
    ]
    current.organizationViews = [{ projectId: null, positions: [], relations: [] }]
    const next = prepareStructureWrite(request(), current, agents, [])
    expect(next.organizationViews).toEqual(current.organizationViews)
    expect(() =>
      prepareStructureWrite({ ...request(), roles: [role] }, current, agents, [])
    ).toThrow('role_reference_in_use')
  })

  it.each([
    ['bad shape', () => ({ ...request(), unexpected: true }), 'invalid_managed_agent_structure'],
    [
      'missing role',
      () => ({
        ...request(),
        appointments: [{ roleId: 'missing', projectId: null, agentIds: [] }]
      }),
      'role_not_found'
    ],
    [
      'missing project',
      () => ({
        ...request(),
        appointments: [{ roleId: 'engineer', projectId: 'missing', agentIds: [] }]
      }),
      'project_not_found'
    ],
    [
      'duplicate appointment',
      () => ({
        ...request(),
        appointments: [...request().appointments, ...request().appointments]
      }),
      'appointment_duplicate'
    ],
    [
      'duplicate candidate',
      () => ({
        ...request(),
        appointments: [{ roleId: 'engineer', projectId: null, agentIds: ['claude', 'claude'] }]
      }),
      'candidate_duplicate'
    ],
    [
      'missing parent',
      () => ({
        ...request(),
        organizationUnits: [
          ...units,
          { id: 'new', name: '新部', kind: 'department', parentId: 'missing' }
        ]
      }),
      'unit_not_found'
    ],
    [
      'invalid root',
      () => ({ ...request(), organizationUnits: [{ ...units[0], kind: 'department' }, units[1]] }),
      'group_root_required'
    ],
    [
      'same sibling name',
      () => ({ ...request(), organizationUnits: [...units, { ...units[1], id: 'second' }] }),
      'unit_name_conflict'
    ],
    [
      'missing manager',
      () => ({ ...request(), roles: [{ ...role, managerRoleId: 'missing' }] }),
      'role_not_found'
    ],
    [
      'unknown position',
      () => ({ ...request(), structurePositions: [{ kind: 'unit', id: 'missing', x: 0, y: 0 }] }),
      'position_not_found'
    ],
    [
      'duplicate position',
      () => ({
        ...request(),
        structurePositions: [
          { kind: 'unit', id: 'group', x: 0, y: 0 },
          { kind: 'unit', id: 'group', x: 1, y: 1 }
        ]
      }),
      'position_duplicate'
    ]
  ])('refuses %s', (_label, value, error) => {
    expect(() => prepareStructureWrite(value(), emptyDirectoryGovernance(), agents, [])).toThrow(
      error
    )
  })

  it('updates only the requested scope and does not bump unchanged profiles', () => {
    const current = prepareStructureWrite(request(), emptyDirectoryGovernance(), agents, [])
    const unchanged = prepareStructureWrite(
      { ...request(), expectedRevision: 1 },
      current,
      agents,
      []
    )
    expect(unchanged.profiles).toEqual(current.profiles)
    const next = prepareStructureWrite(
      {
        ...request(),
        expectedRevision: 1,
        roles: [{ ...role, primaryAgentId: 'codex' }],
        appointments: [{ roleId: 'engineer', projectId: null, agentIds: ['codex'] }]
      },
      current,
      agents,
      []
    )
    expect(
      next.profiles.find((profile) => profile.agentId === 'claude')?.assignments[0].roleIds
    ).toEqual([])
    expect(next.profiles.find((profile) => profile.agentId === 'claude')?.revision).toBe(2)
    expect(next.profiles.find((profile) => profile.agentId === 'codex')?.revision).toBe(1)
  })

  it('refuses directory and profile revision exhaustion', () => {
    const current = emptyDirectoryGovernance()
    current.revision = Number.MAX_SAFE_INTEGER
    expect(() =>
      prepareStructureWrite(
        { ...request(), expectedRevision: current.revision },
        current,
        agents,
        []
      )
    ).toThrow('revision_exhausted')
    current.revision = 0
    current.profiles = [{ agentId: 'claude', revision: Number.MAX_SAFE_INTEGER, assignments: [] }]
    expect(() => prepareStructureWrite(request(), current, agents, [])).toThrow(
      'revision_exhausted'
    )
  })
  it('can undo a new appointment and role in one explicit transaction', () => {
    const current = prepareStructureWrite(request(), emptyDirectoryGovernance(), agents, [])
    const next = prepareStructureWrite(
      {
        ...request(),
        expectedRevision: current.revision,
        roles: emptyDirectoryGovernance().roles,
        appointments: [{ roleId: 'engineer', projectId: null, agentIds: [] }]
      },
      current,
      agents,
      []
    )
    expect(next.roles).toEqual(emptyDirectoryGovernance().roles)
    expect(
      next.profiles.every((profile) =>
        profile.assignments.every((assignment) => !assignment.roleIds.includes('engineer'))
      )
    ).toBe(true)
  })
})
