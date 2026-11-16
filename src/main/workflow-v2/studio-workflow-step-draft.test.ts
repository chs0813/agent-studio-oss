import { describe, expect, it } from 'vitest'
import { createBuiltinWorkflowCompiler } from './workflow-v2-compiler'
import {
  appendWorkflowStep,
  emptyWorkflowDraft
} from '../../shared/agent-studio/studio-workflow-step-draft'

describe('method step editing', () => {
  it('adds consecutive agent steps to the original graph without losing schemas or changing its source', () => {
    const original = emptyWorkflowDraft()
    const first = appendWorkflowStep(original, 'write', 'agent_task')
    expect(first).not.toBeNull()
    if (!first) {
      throw new Error('first step missing')
    }
    const next = appendWorkflowStep(first, 'review', 'agent_task')
    if (!next) {
      throw new Error('second step missing')
    }
    next.nodes = next.nodes.map((node) =>
      node.type !== 'agent_task'
        ? node
        : {
            ...node,
            title: node.id,
            config: {
              ...node.config,
              target: { mode: 'fixed_agent', agentId: `agent-${node.id}` },
              promptTemplate: 'Do the assigned step'
            }
          }
    )
    const { expectedVersion, ...definition } = next
    expect(expectedVersion).toBeNull()
    const plan = createBuiltinWorkflowCompiler().compile({
      ...definition,
      schemaVersion: 2,
      workflowId: 'method',
      version: 1,
      lifecycle: 'draft',
      title: 'Draft',
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z'
    })
    expect(plan.nodes.map((node) => node.id)).toEqual(['start', 'write', 'review', 'end'])
    expect(original.nodes.map((node) => node.id)).toEqual(['start', 'end'])
    expect(original.edges[0].target.nodeId).toBe('end')
  })

  it('does not flatten an ambiguous branching graph or create duplicate node IDs', () => {
    const draft = emptyWorkflowDraft()
    expect(appendWorkflowStep(draft, 'start', 'agent_task')).toBeNull()
    expect(
      appendWorkflowStep(
        { ...draft, edges: [...draft.edges, { ...draft.edges[0], id: 'other' }] },
        'write',
        'agent_task'
      )
    ).toBeNull()
  })

  it('preserves an approval gate in the original compiled path, with rejection left to its owner', () => {
    const gate = appendWorkflowStep(emptyWorkflowDraft(), 'approval', 'approval')
    if (!gate) {
      throw new Error('approval step missing')
    }
    gate.nodes = gate.nodes.map((node) =>
      node.type === 'approval'
        ? { ...node, title: 'Approve', config: { prompt: 'Approve this release?' } }
        : node
    )
    const { expectedVersion, ...definition } = gate
    expect(expectedVersion).toBeNull()
    const plan = createBuiltinWorkflowCompiler().compile({
      ...definition,
      schemaVersion: 2,
      workflowId: 'method',
      version: 1,
      lifecycle: 'draft',
      title: 'Publish',
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z'
    })
    expect(plan.edges.find((edge) => edge.source.nodeId === 'approval')?.source.port).toBe(
      'approved'
    )
    expect(plan.nodes.find((node) => node.id === 'approval')?.config.prompt).toBe(
      'Approve this release?'
    )
  })
})
