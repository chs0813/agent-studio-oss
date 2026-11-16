import { describe, expect, it } from 'vitest'

import type { WorkflowNodeDefinition } from '../../../../shared/agent-studio/workflow-types'
import {
  TOPOLOGY_NODE_HEIGHT,
  TOPOLOGY_NODE_WIDTH,
  layoutWorkflowTopology
} from './workflow-topology-layout'

const task = (id: string, dependsOn: string[] = []): WorkflowNodeDefinition => ({
  id,
  kind: 'task',
  title: id,
  dependsOn,
  task: {
    workspaceId: 'workspace-1',
    targetAgentId: 'agent-1',
    prompt: 'Run',
    maxAttempts: 1
  }
})

describe('layoutWorkflowTopology', () => {
  it('places a node one column past its dependency', () => {
    const layout = layoutWorkflowTopology([task('a'), task('b', ['a'])])

    const a = layout.nodes.find((placement) => placement.node.id === 'a')
    const b = layout.nodes.find((placement) => placement.node.id === 'b')
    expect(a?.column).toBe(0)
    expect(b?.column).toBe(1)
    expect(b?.x).toBe(TOPOLOGY_NODE_WIDTH + 56)
  })

  // Why this is the case the function exists for: a fan-in has several inputs, and they do not
  // have to finish at the same depth. Taking the deepest one — not the first, and not the count —
  // is what keeps every edge pointing forward. A layout that used the first dependency would draw
  // this graph with an edge running backwards.
  it('places a fan-in past its deepest input, not its first', () => {
    const layout = layoutWorkflowTopology([task('a'), task('b', ['a']), task('merge', ['a', 'b'])])

    const merge = layout.nodes.find((placement) => placement.node.id === 'merge')
    const b = layout.nodes.find((placement) => placement.node.id === 'b')
    expect(merge?.column).toBe(2)
    expect(merge?.column).toBeGreaterThan(b?.column ?? -1)
  })

  it('stacks same-column nodes into rows instead of overlapping them', () => {
    const layout = layoutWorkflowTopology([task('a'), task('b'), task('c')])

    const rows = layout.nodes.map((placement) => placement.row).sort()
    expect(rows).toEqual([0, 1, 2])
    expect(new Set(layout.nodes.map((placement) => placement.y)).size).toBe(3)
    expect(layout.height).toBe(3 * TOPOLOGY_NODE_HEIGHT + 2 * 16)
  })

  it('draws one edge per dependency and drops ones pointing at nothing', () => {
    const layout = layoutWorkflowTopology([task('a'), task('b', ['a']), task('c', ['missing'])])

    expect(layout.edges).toEqual([{ from: 'a', to: 'b' }])
  })

  it('stays finite when a definition somehow contains a cycle', () => {
    // The compiler rejects a cycle, so this cannot arrive through the app. It is here because a
    // depth walk with no bound would hang the renderer instead of drawing something wrong.
    const layout = layoutWorkflowTopology([task('a', ['b']), task('b', ['a'])])

    expect(layout.nodes).toHaveLength(2)
    expect(Number.isFinite(layout.width)).toBe(true)
  })
})
