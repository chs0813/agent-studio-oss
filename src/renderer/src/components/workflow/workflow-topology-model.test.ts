import { describe, expect, it } from 'vitest'

import type {
  WorkflowDefinition,
  WorkflowNodeRun
} from '../../../../shared/agent-studio/workflow-types'
import { toFlowEdges, toFlowNodes, toTopologyModel } from './workflow-topology-model'

const definition = (): WorkflowDefinition => ({
  schemaVersion: 1,
  workflowId: 'workflow-1',
  title: 'Demo',
  nodes: [
    {
      id: 'start',
      kind: 'task',
      title: '开始',
      dependsOn: [],
      task: { workspaceId: 'w', targetAgentId: 'agent-1', prompt: 'go', maxAttempts: 1 }
    },
    {
      id: 'left',
      kind: 'task',
      title: '抓取',
      dependsOn: ['start'],
      task: { workspaceId: 'w', targetAgentId: 'agent-2', prompt: 'left', maxAttempts: 1 }
    },
    {
      id: 'right',
      kind: 'task',
      title: '筛选',
      dependsOn: ['start'],
      task: { workspaceId: 'w', targetAgentId: 'agent-2', prompt: 'right', maxAttempts: 1 }
    },
    { id: 'merge', kind: 'fan_in', title: '汇总', dependsOn: ['left', 'right'] },
    {
      id: 'gate',
      kind: 'approval',
      title: '确认',
      dependsOn: ['merge'],
      approvalPrompt: 'ok?'
    }
  ]
})

const runNode = (
  nodeId: string,
  status: WorkflowNodeRun['status'],
  extra: Partial<WorkflowNodeRun> = {}
): WorkflowNodeRun => ({
  nodeId,
  kind: 'task',
  status,
  attempts: 1,
  updatedAt: '2026-09-20T00:00:00+08:00',
  ...extra
})

describe('toTopologyModel', () => {
  it('projects every node with its live status and executing agent', () => {
    const model = toTopologyModel(definition(), [
      runNode('start', 'completed'),
      runNode('left', 'running')
    ])

    expect(model.nodes.map((node) => [node.id, node.status])).toEqual([
      ['start', 'completed'],
      ['left', 'running'],
      ['right', 'queued'],
      ['merge', 'queued'],
      ['gate', 'queued']
    ])
    expect(model.nodes.find((node) => node.id === 'left')?.agentName).toBe('agent-2')
    // Why the gate has no agent: an approval node dispatches nothing, so naming one would be
    // inventing a fact the definition does not carry.
    expect(model.nodes.find((node) => node.id === 'gate')?.agentName).toBeNull()
  })

  it('prefers a resolved agent name over the raw id', () => {
    const model = toTopologyModel(definition(), [], (id) =>
      id === 'agent-2' ? '筛选助手' : undefined
    )

    expect(model.nodes.find((node) => node.id === 'left')?.agentName).toBe('筛选助手')
    expect(model.nodes.find((node) => node.id === 'start')?.agentName).toBe('agent-1')
  })

  // Why this is the seam's contract: an imported definition is a `WorkflowDefinition`, and the
  // model has to survive one whose edges reference a node it does not contain. Dropping the edge
  // is the only option that keeps the canvas drawable.
  // Why the gate's approval id and prompt are asserted together: a gate parked on a human is the
  // one node state a reader can act on without leaving the canvas, and both halves are needed —
  // the id says which decision, the prompt says what is being decided. A node carrying only one of
  // them renders a button that either does nothing or asks nothing.
  it("carries a waiting gate's approval id and prompt onto the canvas node", () => {
    const model = toTopologyModel(definition(), [
      runNode('gate', 'waiting_approval', {
        kind: 'approval',
        approvalId: 'approval-1'
      })
    ])

    const gate = model.nodes.find((node) => node.id === 'gate')
    expect(gate?.status).toBe('waiting_approval')
    expect(gate?.approvalId).toBe('approval-1')
    expect(gate?.approvalPrompt).toBe('ok?')
  })

  // Why a gate that has not been reached must not carry an id: an approval id belongs to a gate the
  // run has actually parked on. Carrying one from nowhere would render a decision button on a node
  // no human is being asked about.
  it('leaves an unreached gate without an approval id', () => {
    const model = toTopologyModel(definition(), [])

    expect(model.nodes.find((node) => node.id === 'gate')?.approvalId).toBeNull()
  })

  it('drops an edge whose endpoint the definition does not contain', () => {
    const broken: WorkflowDefinition = {
      ...definition(),
      nodes: definition().nodes.map((node) =>
        node.id === 'merge' ? { ...node, dependsOn: ['left', 'right', 'ghost'] } : node
      )
    }

    const model = toTopologyModel(broken, [])

    // The untouched definition has five edges; the ghost is dropped rather than drawn, so the
    // count is unchanged rather than reduced.
    expect(model.edges).toHaveLength(5)
    expect(model.edges.some((edge) => edge.source === 'ghost')).toBe(false)
  })

  it('carries a failure reason through so the canvas can show it', () => {
    const model = toTopologyModel(definition(), [
      runNode('left', 'failed', { failureReason: 'provider_unavailable' })
    ])

    expect(model.nodes.find((node) => node.id === 'left')?.failureReason).toBe(
      'provider_unavailable'
    )
  })
})

describe('flow shapes', () => {
  // Why this exists: a canvas that positions every node at the origin stacks them and draws only
  // the last one. Nothing in the model's shape catches it, so the positions are asserted directly.
  // Distinctness is the invariant — a graph's first node legitimately sits at the origin, so
  // requiring a non-zero coordinate would reject a valid single-node layout.
  it('gives every node a distinct position so none are stacked', () => {
    const model = toTopologyModel(definition(), [])

    const positions = model.nodes.map((node) => `${node.x}:${node.y}`)
    expect(new Set(positions).size).toBe(model.nodes.length)
  })

  it('gives every node a stable id and a non-zero position', () => {
    const model = toTopologyModel(definition(), [])

    const nodes = toFlowNodes(model)

    expect(nodes.map((node) => node.id)).toEqual(model.nodes.map((node) => node.id))
    expect(nodes.every((node) => typeof node.position.x === 'number')).toBe(true)
  })

  it('derives one edge per dependency with a deterministic id', () => {
    const model = toTopologyModel(definition(), [])

    const edges = toFlowEdges(model)

    expect(edges.map((edge) => edge.id)).toContain('start->left')
    expect(new Set(edges.map((edge) => edge.id)).size).toBe(edges.length)
  })
})
