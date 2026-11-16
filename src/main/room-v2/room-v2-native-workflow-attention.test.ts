import { describe, expect, it } from 'vitest'

import type {
  WorkflowRunRecord,
  WorkflowDefinition,
  WorkflowNodeDefinition
} from '../../shared/agent-studio/workflow-types'
import {
  projectNativeWorkflowAttention,
  type RoomV2WorkflowAttentionScope
} from './room-v2-native-workflow-attention'

const RUN_ID = 'workflow-run-attention'

function agentTask(nodeId: string, agentId: string): WorkflowNodeDefinition {
  return {
    id: nodeId,
    kind: 'task',
    title: nodeId,
    dependsOn: [],
    task: {
      workspaceId: 'global-floating-terminal',
      targetAgentId: agentId,
      prompt: `Run ${nodeId}`,
      maxAttempts: 1,
      output: { mode: 'reply_ref' }
    }
  }
}

function approvalNode(): WorkflowNodeDefinition {
  return {
    id: 'gate',
    kind: 'approval',
    title: 'gate',
    dependsOn: [],
    approvalPrompt: 'Approve?'
  }
}

function definition(nodes: WorkflowNodeDefinition[]): WorkflowDefinition {
  return {
    schemaVersion: 1,
    workflowId: 'workflow-attention',
    title: 'Attention workflow',
    nodes
  }
}

function run(overrides: {
  status?: WorkflowRunRecord['status']
  gateNodeStatus?: 'waiting_approval' | 'completed'
  agents?: readonly string[]
  updatedAt?: string
}): WorkflowRunRecord {
  const definitionNodes: WorkflowNodeDefinition[] = [
    ...(overrides.agents ?? ['agent-a']).map((agentId, index) =>
      agentTask(`task-${index}`, agentId)
    ),
    approvalNode()
  ]
  const updatedAt = overrides.updatedAt ?? '2026-09-20T10:00:00.000Z'
  return {
    schemaVersion: 1,
    workflowRunId: RUN_ID,
    correlationId: 'correlation-attention',
    executionAuthority: 'native_orchestration',
    status: overrides.status ?? 'waiting_approval',
    definition: definition(definitionNodes),
    nodes: definitionNodes.map((node) => ({
      nodeId: node.id,
      kind: node.kind,
      // Why the gate alone is configurable: everything else in these cases is settled, so the
      // only thing that should move the outcome is the gate's own state.
      status: node.id === 'gate' ? (overrides.gateNodeStatus ?? 'waiting_approval') : 'completed',
      attempts: 1,
      updatedAt
    })),
    updatedAt
  }
}

function scope(roomId: string, memberAgentIds: readonly string[]): RoomV2WorkflowAttentionScope {
  return { roomId, memberAgentIds }
}

describe('projectNativeWorkflowAttention', () => {
  it('projects a parked gate into the room that holds the run agent', () => {
    const items = projectNativeWorkflowAttention({
      runs: [run({})],
      scopes: [scope('room-a', ['agent-a', 'agent-b'])]
    })

    expect(items).toEqual([
      {
        schemaVersion: 2,
        id: `attention-workflow-${RUN_ID}`,
        roomId: 'room-a',
        source: { kind: 'workflow', id: RUN_ID },
        category: 'approval_required',
        status: 'open',
        createdAt: '2026-09-20T10:00:00.000Z',
        updatedAt: '2026-09-20T10:00:00.000Z'
      }
    ])
  })

  it('projects into every room that shares an agent, not just the first', () => {
    const items = projectNativeWorkflowAttention({
      runs: [run({})],
      scopes: [
        scope('room-a', ['agent-a']),
        scope('room-b', ['agent-a']),
        scope('room-c', ['agent-z'])
      ]
    })

    expect(items.map((item) => item.roomId)).toEqual(['room-a', 'room-b'])
  })

  it('projects nothing when no room holds any of the run agents', () => {
    const items = projectNativeWorkflowAttention({
      runs: [run({})],
      scopes: [scope('room-a', ['agent-z'])]
    })

    expect(items).toEqual([])
  })

  it('ignores a run whose gate is already decided', () => {
    const items = projectNativeWorkflowAttention({
      runs: [run({ gateNodeStatus: 'completed', status: 'completed' })],
      scopes: [scope('room-a', ['agent-a'])]
    })

    expect(items).toEqual([])
  })

  it('reads the parked gate from the node, not the run status', () => {
    // Why this case exists: `overallStatus` ranks `blocked` above `waiting_approval`, so a run
    // with a parked gate and a blocked sibling reports `blocked` while its gate is still the
    // thing a human has to act on. Trusting the run status here would drop it.
    const blockedRun = run({ status: 'blocked' })
    const items = projectNativeWorkflowAttention({
      runs: [blockedRun],
      scopes: [scope('room-a', ['agent-a'])]
    })

    expect(items).toHaveLength(1)
    expect(items[0]?.source).toEqual({ kind: 'workflow', id: RUN_ID })
  })

  it('derives a stable id, so re-projecting is indistinguishable from the first time', () => {
    const first = projectNativeWorkflowAttention({
      runs: [run({})],
      scopes: [scope('room-a', ['agent-a'])]
    })
    const second = projectNativeWorkflowAttention({
      runs: [run({})],
      scopes: [scope('room-a', ['agent-a'])]
    })

    expect(second).toEqual(first)
  })

  it('takes the run timestamp, so a gate parked later is visibly newer', () => {
    const items = projectNativeWorkflowAttention({
      runs: [run({ updatedAt: '2026-09-20T11:30:00.000Z' })],
      scopes: [scope('room-a', ['agent-a'])]
    })

    expect(items[0]?.updatedAt).toBe('2026-09-20T11:30:00.000Z')
    expect(items[0]?.createdAt).toBe('2026-09-20T11:30:00.000Z')
  })
})
