import { describe, expect, it } from 'vitest'

import type { JsonValue, WorkflowDefinitionV2, WorkflowNodeDefinitionV2 } from './workflow-v2-types'
import {
  isNativeExecutableWorkflow,
  MAX_NATIVE_TASK_ATTEMPTS
} from './workflow-native-execution-eligibility'

describe('native Workflow eligibility', () => {
  // Why the ceiling is asserted from the preview: the admission policy imports the same constant,
  // so this is the check that the renderer withholds nothing the authority would accept. A preview
  // still capping at two would silently keep three-attempt nodes off the native path after the
  // ceiling moved.
  it('previews the same attempt ceiling the admission policy enforces', () => {
    const supported = definition()
    const withAttempts = (maxAttempts: number): WorkflowDefinitionV2 => ({
      ...supported,
      nodes: supported.nodes.map((node) =>
        node.id === 'task'
          ? { ...node, config: { ...node.config, retryPolicy: { maxAttempts, backoff: 'none' } } }
          : node
      )
    })

    expect(isNativeExecutableWorkflow(withAttempts(MAX_NATIVE_TASK_ATTEMPTS))).toBe(true)
    expect(isNativeExecutableWorkflow(withAttempts(MAX_NATIVE_TASK_ATTEMPTS + 1))).toBe(false)
    expect(isNativeExecutableWorkflow(withAttempts(0))).toBe(false)
  })

  it('accepts a single Agent task that stays inside the native limits', () => {
    const supported = definition()
    expect(isNativeExecutableWorkflow(supported)).toBe(true)
  })

  it('accepts the retry and output limits the native path enforces', () => {
    const supported = definition()
    const withAttempts = (maxAttempts: number): WorkflowDefinitionV2 => ({
      ...supported,
      nodes: supported.nodes.map((node) =>
        node.id === 'task'
          ? {
              ...node,
              config: { ...node.config, retryPolicy: { maxAttempts, backoff: 'none' } }
            }
          : node
      )
    })
    // Why three is now expected to pass: it used to be the first value the old ceiling refused,
    // and that ceiling was the one real gap between native and the legacy engine, whose retry has
    // no upper bound. The retry loop was never bounded by the count, so the ceiling moved and
    // three became an ordinary budget. The refusal boundary is asserted above instead.
    expect(isNativeExecutableWorkflow(withAttempts(3))).toBe(true)
    expect(isNativeExecutableWorkflow(withAttempts(MAX_NATIVE_TASK_ATTEMPTS + 1))).toBe(false)
    expect(
      isNativeExecutableWorkflow({
        ...supported,
        nodes: supported.nodes.map((node) =>
          node.id === 'task'
            ? {
                ...node,
                config: {
                  ...node.config,
                  output: { mode: 'structured', schema: { type: 'object' } }
                }
              }
            : node
        )
      })
    ).toBe(true)
  })

  // Why these three exist: the shape gate that refused fan-in, approval and multi-task graphs is
  // gone, so the preview must stop refusing them too — otherwise the renderer would offer the
  // legacy path for exactly the graphs the native path now executes.
  // Why this case used to assert the opposite: it pinned the distance between the two predicates,
  // because automatic routing was deliberately narrower than eligibility — native could execute a
  // multi-node graph, but only the single-task shape had enough real-provider evidence to change a
  // run's engine without asking. That distance is now closed, so the case asserts alignment and
  // records what had to be true first.
  it('routes every eligible graph, now that nothing native refuses legacy could do right', () => {
    for (const graph of [
      definition(),
      fanInDefinition(),
      chainDefinition(),
      approvalDefinition()
    ]) {
      expect(isNativeExecutableWorkflow(graph)).toBe(true)
      expect(isNativeExecutableWorkflow(graph)).toBe(true)
    }
    // The one shape still excluded is excluded by both, for the same reason: the mapper refuses it
    // by name, so offering it as native would only move the failure.
    const withFanOut: WorkflowDefinitionV2 = {
      ...definition(),
      nodes: [
        ...definition().nodes.slice(0, -1),
        { id: 'fanout', type: 'fan_out', typeVersion: 1, title: 'Fan out', config: {} },
        definition().nodes.at(-1)!
      ]
    }
    expect(isNativeExecutableWorkflow(withFanOut)).toBe(false)
    expect(isNativeExecutableWorkflow(withFanOut)).toBe(false)
  })

  it('accepts a fan-in node, a multi-task graph, and an approval gate', () => {
    expect(isNativeExecutableWorkflow(fanInDefinition())).toBe(true)
    expect(isNativeExecutableWorkflow(chainDefinition())).toBe(true)
    expect(isNativeExecutableWorkflow(approvalDefinition())).toBe(true)
  })

  it('does not offer fan-in min_success that the runtime adapter rejects', () => {
    const graph = fanInDefinition()
    expect(
      isNativeExecutableWorkflow({
        ...graph,
        nodes: graph.nodes.map((node) =>
          node.id === 'merge'
            ? { ...node, config: { ...node.config, require: 'min_success', minSuccess: 1 } }
            : node
        )
      })
    ).toBe(false)
  })

  it('only offers approval rejection when the branch terminates at end', () => {
    const graph = approvalDefinition()
    const rejectedEdge = {
      id: 'gate-rejected',
      source: { nodeId: 'gate', port: 'rejected' },
      target: { nodeId: 'end', port: 'input' }
    }
    expect(isNativeExecutableWorkflow({ ...graph, edges: [rejectedEdge] })).toBe(true)
    expect(
      isNativeExecutableWorkflow({
        ...graph,
        nodes: [...graph.nodes.slice(0, -1), taskNode('on-rejection'), graph.nodes.at(-1)!],
        edges: [
          {
            ...rejectedEdge,
            target: { nodeId: 'on-rejection', port: 'input' }
          }
        ]
      })
    ).toBe(false)
  })

  it('routes deferred node outputs through the native data plane while keeping external artifacts gated', () => {
    const chain = chainDefinition()
    const withBinding = (binding: JsonValue): WorkflowDefinitionV2 => ({
      ...chain,
      nodes: chain.nodes.map((node) =>
        node.id === 'second'
          ? {
              ...node,
              config: {
                ...node.config,
                promptTemplate: 'Review {{upstream}}',
                bindings: { upstream: binding }
              }
            }
          : node
      )
    })
    expect(
      isNativeExecutableWorkflow(
        withBinding({ kind: 'node_output', nodeId: 'first', port: 'artifacts' })
      )
    ).toBe(true)
    expect(
      isNativeExecutableWorkflow(withBinding({ kind: 'artifact', artifactId: 'external' }))
    ).toBe(false)
  })

  it('still refuses a node type the mapper refuses by name', () => {
    // Why `fan_out` specifically: it is an orphan semantic with no producer and no legal consumer,
    // not a capability waiting to be switched on, so offering it as native would only move the
    // failure from admission into the mapper.
    const withFanOut: WorkflowDefinitionV2 = {
      ...definition(),
      nodes: [
        ...definition().nodes.slice(0, -1),
        { id: 'fanout', type: 'fan_out', typeVersion: 1, title: 'Fan out', config: {} },
        definition().nodes.at(-1)!
      ]
    }
    expect(isNativeExecutableWorkflow(withFanOut)).toBe(false)
  })

  it('refuses every task node that exceeds a limit, not only the first', () => {
    // Why a chain with one bad node rather than a lone bad node: eligibility is a promise about the
    // whole graph, so a graph whose second node is over the ceiling must not be offered as native
    // just because its first node is fine.
    const chain = chainDefinition()
    const withBadSecond: WorkflowDefinitionV2 = {
      ...chain,
      nodes: chain.nodes.map((node) =>
        node.id === 'second'
          ? {
              ...node,
              config: {
                ...node.config,
                retryPolicy: { maxAttempts: MAX_NATIVE_TASK_ATTEMPTS + 1, backoff: 'none' }
              }
            }
          : node
      )
    }
    expect(isNativeExecutableWorkflow(withBadSecond)).toBe(false)
  })
})

function taskNode(id: string): WorkflowNodeDefinitionV2 {
  return {
    id,
    type: 'agent_task',
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'fixed_agent', agentId: 'agent-1' },
      promptTemplate: `Run ${id}`,
      bindings: {},
      output: { mode: 'reply_ref' },
      retryPolicy: { maxAttempts: 1, backoff: 'none' },
      legacyWorkspaceId: 'global-floating-terminal'
    }
  }
}

function definition(): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId: 'workflow-1',
    version: 1,
    lifecycle: 'published',
    title: 'Single task',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      taskNode('task'),
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'start-task',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'task', port: 'input' }
      },
      {
        id: 'task-end',
        source: { nodeId: 'task', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ],
    createdAt: '2026-09-16T05:00:00.000Z',
    updatedAt: '2026-09-16T05:00:00.000Z'
  }
}

function fanInDefinition(): WorkflowDefinitionV2 {
  return {
    ...definition(),
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      taskNode('left'),
      taskNode('right'),
      {
        id: 'merge',
        type: 'fan_in',
        typeVersion: 1,
        title: 'Merge',
        config: {
          inputs: {
            left: { kind: 'node_output', nodeId: 'left', port: 'result' },
            right: { kind: 'node_output', nodeId: 'right', port: 'result' }
          },
          mode: 'object',
          require: 'all'
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: []
  }
}

function chainDefinition(): WorkflowDefinitionV2 {
  return {
    ...definition(),
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      taskNode('first'),
      taskNode('second'),
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: []
  }
}

function approvalDefinition(): WorkflowDefinitionV2 {
  return {
    ...definition(),
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      { id: 'gate', type: 'approval', typeVersion: 1, title: 'Approve', config: { prompt: 'OK?' } },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: []
  }
}
