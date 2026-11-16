import { describe, expect, it } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { buildOrganizationGraph } from './managed-agent-organization-graph'
import {
  directoryProjectOptions,
  projectOrganizationAgents,
  scopeFromValue,
  scopeValue
} from './managed-agent-organization-projection'

const agent = (id: string): ManagedAgentInstance => ({
  id,
  displayName: id === 'a' ? '林舟' : id,
  system: 'codex',
  workspaceId: 'execution-only',
  workspacePath: null,
  createdAt: '2026-10-03T00:00:00Z',
  lastOpenedAt: null,
  tabId: null
})
function snapshot(): ManagedAgentDirectorySnapshot {
  return {
    ...emptyDirectoryGovernance(),
    projects: [
      { id: 'p1', displayName: '项目一' },
      { id: 'p2', displayName: '项目二' }
    ],
    profiles: [
      {
        agentId: 'a',
        revision: 1,
        assignments: [
          { projectId: null, roleIds: ['studio-role-controller'], responsibilities: 'default' },
          { projectId: 'p1', roleIds: ['studio-role-executor'], responsibilities: '实现' },
          { projectId: 'p2', roleIds: ['studio-role-reviewer'], responsibilities: '复核' }
        ]
      },
      {
        agentId: 'orphan',
        revision: 1,
        assignments: [{ projectId: 'missing', roleIds: [], responsibilities: '' }]
      }
    ]
  }
}

describe('shared directory and organization projection', () => {
  it('keeps group appointments visible and searchable when an Agent also has project roles', () => {
    const directory = snapshot()
    directory.organizationUnits = [
      { id: 'engineering', name: '研发部门', kind: 'group', parentId: null }
    ]
    directory.roles = directory.roles.map((role) =>
      role.id === 'studio-role-controller' ? { ...role, organizationUnitId: 'engineering' } : role
    )
    const matched = projectOrganizationAgents([agent('a')], directory, 'all', '研发部门')
    expect(matched).toHaveLength(1)
    expect(matched[0].organizationAffiliations).toEqual(['研发部门 · 主控'])
    expect(matched[0].memberships.map((membership) => membership.projectId)).toEqual(['p1', 'p2'])
  })
  const agents = [agent('a'), agent('unassigned'), agent('orphan')]
  it('filters explicit business memberships and scoped roles, never execution workspace', () => {
    const data = snapshot()
    expect(projectOrganizationAgents(agents, data, { projectId: 'execution-only' }, '')).toEqual([])
    const one = projectOrganizationAgents(agents, data, { projectId: 'p1' }, '')
    expect(one.map((entry) => entry.instance.id)).toEqual(['a'])
    expect(one[0].memberships[0].roleNames).toEqual(['执行'])
    expect(
      projectOrganizationAgents(agents, data, { projectId: 'p2' }, '审核')[0].memberships[0]
        .roleNames
    ).toEqual(['审核'])
    expect(projectOrganizationAgents(agents, data, { projectId: 'p1' }, '审核')).toEqual([])
  })

  it('treats only agents without named memberships as unassigned, not missing references', () => {
    const data = snapshot()
    expect(
      projectOrganizationAgents(agents, data, 'unassigned', '').map((entry) => entry.instance.id)
    ).toEqual(['unassigned'])
    const orphan = projectOrganizationAgents(agents, data, { projectId: 'missing' }, '')
    expect(orphan[0].memberships[0].unavailable).toBe(true)
    expect(
      directoryProjectOptions(data, agents).find((entry) => entry.id === 'missing')?.unavailable
    ).toBe(true)
    expect(projectOrganizationAgents(agents, null, 'unassigned', '')).toEqual([])
    expect(projectOrganizationAgents(agents, null, 'all', '')).toHaveLength(3)
  })

  it('preserves stable identity across multiple graph memberships without invented manager edges', () => {
    const views = projectOrganizationAgents(agents, snapshot(), 'all', '')
    const graph = buildOrganizationGraph(views, () => {})
    const occurrences = graph.nodes.filter(
      (node) => node.data.kind === 'agent' && node.data.instance.id === 'a'
    )
    expect(occurrences).toHaveLength(2)
    expect(occurrences.every((node) => node.style?.pointerEvents === 'all')).toBe(true)
    expect(new Set(graph.nodes.map((node) => node.id)).size).toBe(graph.nodes.length)
    expect(
      graph.edges.every(
        (edge) => edge.source.startsWith('project:') && edge.target.startsWith('agent:')
      )
    ).toBe(true)
    expect(graph.nodes.every((node) => node.draggable === false)).toBe(true)
    expect(agents[0]).not.toHaveProperty('managerId')
    expect(snapshot()).not.toHaveProperty('permissions')
  })

  it('projects only saved relationships and offsets project-local layouts without granting authority', () => {
    const views = projectOrganizationAgents(agents, snapshot(), 'all', '')
    const layout = [
      { projectId: 'p1', positions: [{ agentId: 'a', x: 400, y: 250 }], relations: [] }
    ]
    const graph = buildOrganizationGraph(views, () => {}, layout)
    expect(graph.nodes.find((node) => node.id === 'agent:["p1","a"]')?.position.y).toBe(250)
    const single = buildOrganizationGraph(
      projectOrganizationAgents(agents, snapshot(), { projectId: 'p1' }, ''),
      () => {},
      layout,
      true
    )
    expect(single.nodes.find((node) => node.data.kind === 'agent')?.position).toEqual({
      x: 400,
      y: 250
    })
    expect(single.nodes.every((node) => node.draggable)).toBe(true)
    expect(graph.nodes.every((node) => !node.draggable)).toBe(true)
  })

  it('renders manager arrows and collaboration separately, excluding retired or unavailable endpoints', () => {
    const directory = snapshot()
    directory.profiles.push({
      agentId: 'b',
      revision: 1,
      assignments: [{ projectId: 'p1', roleIds: [], responsibilities: '' }]
    })
    const relations = [
      {
        id: 'report',
        kind: 'reports-to' as const,
        sourceAgentId: 'a',
        targetAgentId: 'b',
        active: true
      },
      {
        id: 'collab',
        kind: 'collaborates-with' as const,
        sourceAgentId: 'a',
        targetAgentId: 'b',
        active: true
      },
      {
        id: 'retired',
        kind: 'reports-to' as const,
        sourceAgentId: 'b',
        targetAgentId: 'a',
        active: false
      },
      {
        id: 'unavailable',
        kind: 'reports-to' as const,
        sourceAgentId: 'a',
        targetAgentId: 'missing',
        active: true
      }
    ]
    const graph = buildOrganizationGraph(
      projectOrganizationAgents([agent('a'), agent('b')], directory, { projectId: 'p1' }, ''),
      () => {},
      [{ projectId: 'p1', positions: [], relations }]
    )
    const edges = graph.edges.filter((edge) => edge.id.startsWith('relation:'))
    expect(edges).toHaveLength(2)
    expect(edges[0].source).toBe('agent:["p1","a"]')
    expect(edges[0].target).toBe('agent:["p1","b"]')
    expect(edges[0].markerEnd).toMatchObject({ type: 'arrowclosed' })
    expect(edges[1].markerEnd).toBeUndefined()
    expect(edges[0].sourceHandle).toBe('relation-source')
    expect(edges[0].targetHandle).toBe('relation-target')
    expect(edges[1].sourceHandle).toBe('collaboration-source')
    expect(edges[1].targetHandle).toBe('collaboration-target')
    expect(edges[1].style?.strokeDasharray).toBe('4 4')
  })

  it('keeps normalized search, filter ID round trips and an explicit graph display budget', () => {
    const data = snapshot()
    expect(projectOrganizationAgents(agents, data, 'all', 'ＣＯＤＥＸ')).toHaveLength(3)
    expect(scopeFromValue(scopeValue({ projectId: 'project:all' }))).toEqual({
      projectId: 'project:all'
    })
    const many = Array.from({ length: 201 }, (_, i) => agent(String(i)))
    const graph = buildOrganizationGraph(projectOrganizationAgents(many, data, 'all', ''), () => {})
    expect(graph.limited).toBe(true)
    expect(graph.memberships).toBe(201)
    expect(graph.nodes.filter((node) => node.data.kind === 'agent')).toHaveLength(200)
    expect(many).toHaveLength(201)
  })
})
