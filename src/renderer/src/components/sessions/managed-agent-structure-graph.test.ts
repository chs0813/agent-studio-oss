import { describe, expect, it } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import { buildStructureGraph } from './managed-agent-structure-graph'

describe('group graph derives appointments from the directory', () => {
  it('keeps legacy unbound roles readable and preserves identity when a display name is unavailable', () => {
    const snapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      roles: [
        { id: 'legacy', name: 'Existing role', responsibilities: 'Preserve', primaryAgentId: 'a' }
      ],
      profiles: [
        {
          agentId: 'a',
          revision: 1,
          assignments: [{ projectId: null, roleIds: ['legacy'], responsibilities: '' }]
        }
      ]
    }
    const graph = buildStructureGraph(snapshot, [])
    expect(graph.nodes[0].data).toMatchObject({
      entityId: 'legacy',
      candidates: ['a'],
      primary: 'a'
    })
    expect(graph.edges).toEqual([])
  })

  it('lays nested units out top-down and keeps project appointments visible', () => {
    const snapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [
        { id: 'group', name: 'Group', kind: 'group', parentId: null } as const,
        { id: 'department', name: 'Department', kind: 'department', parentId: 'group' } as const,
        { id: 'team', name: 'Team', kind: 'team', parentId: 'department' } as const
      ],
      roles: [{ id: 'dev', name: 'Developer', responsibilities: '', organizationUnitId: 'team' }],
      structurePositions: [{ kind: 'unit', id: 'department', x: 180, y: 200 } as const],
      profiles: [
        {
          agentId: 'project-only',
          revision: 1,
          assignments: [{ projectId: 'p', roleIds: ['dev'], responsibilities: '' }]
        }
      ]
    }
    const graph = buildStructureGraph(snapshot, [
      { id: 'project-only', displayName: 'Project appointee' }
    ])
    // Each level opens a row below; a single chain stays in one column.
    expect(graph.nodes.find((node) => node.id === 'unit:department')?.position).toEqual({
      x: 0,
      y: 170
    })
    expect(graph.nodes.find((node) => node.id === 'role:dev')?.position).toEqual({ x: 0, y: 510 })
    expect(graph.nodes.find((node) => node.id === 'role:dev')?.data.candidates).toEqual([
      'Project appointee'
    ])
    expect(graph.edges).toContainEqual(
      expect.objectContaining({ source: 'unit:department', target: 'unit:team' })
    )
  })
  it('shows vacant positions and the same candidates as directory profiles', () => {
    const snapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      organizationUnits: [{ id: 'group', name: '集团', kind: 'group', parentId: null } as const],
      roles: [
        {
          id: 'lead',
          name: '主管',
          responsibilities: '',
          organizationUnitId: 'group',
          primaryAgentId: 'a'
        },
        {
          id: 'review',
          name: '审核',
          responsibilities: '',
          organizationUnitId: 'group',
          managerRoleId: 'lead'
        }
      ],
      profiles: [
        {
          agentId: 'a',
          revision: 1,
          assignments: [{ projectId: null, roleIds: ['lead'], responsibilities: '' }]
        }
      ]
    }
    const graph = buildStructureGraph(snapshot, [{ id: 'a', displayName: '林舟' }])
    expect(graph.nodes.find((node) => node.id === 'role:lead')?.data.candidates).toEqual(['林舟'])
    expect(graph.nodes.find((node) => node.id === 'role:review')?.data.candidates).toEqual([])
    expect(
      graph.edges.some((edge) => edge.source === 'role:review' && edge.target === 'role:lead')
    ).toBe(true)
    expect(graph.nodes).toHaveLength(3)
  })

  it('lists every Agent without a department in one Unassigned node below the chart', () => {
    const snapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      profiles: [
        {
          agentId: 'seated',
          revision: 1,
          assignments: [
            { projectId: null, roleIds: ['studio-role-executor'], responsibilities: '' }
          ]
        },
        {
          agentId: 'project-only',
          revision: 1,
          assignments: [{ projectId: 'p', roleIds: ['studio-role-executor'], responsibilities: '' }]
        }
      ]
    }
    const graph = buildStructureGraph(snapshot, [
      { id: 'seated', displayName: 'Seated', system: 'codex' },
      { id: 'project-only', displayName: 'Project only', system: 'claude' },
      { id: 'new', displayName: 'New', system: 'grok' },
      { id: 'off', displayName: 'Off', system: 'grok', disabled: true }
    ])
    const unplaced = graph.nodes.find((node) => node.data.kind === 'unplaced')
    expect(unplaced?.data.seats.map((seat) => seat.agentId)).toEqual(['project-only', 'new'])
    expect(unplaced?.position.y).toBeGreaterThan(
      Math.max(...graph.nodes.filter((node) => node !== unplaced).map((node) => node.position.y))
    )
  })
})
