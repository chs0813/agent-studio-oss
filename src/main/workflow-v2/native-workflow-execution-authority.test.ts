import { describe, expect, it, vi } from 'vitest'

import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { nativeWorkflowOutputPersistence } from '../workflow/native-workflow-output-persistence'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { LegacyNativeWorkflowFixture } from './legacy-native-workflow.fixture'
import { NativeWorkflowExecutionBindingRepository } from './native-workflow-execution-binding-repository'
import { WorkflowV2Compiler } from './workflow-v2-compiler'

const NOW = '2026-09-16T04:00:00.000Z'

describe('NativeWorkflowExecutionAuthority', () => {
  it('prepares a pending Codex binding before persisting or dispatching a native run', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = providerHarness()
    const agent: ManagedAgentInstance = {
      id: 'agent-1',
      system: 'codex',
      displayName: 'Codex Agent',
      workspaceId: 'global-floating-terminal',
      workspacePath: '/tmp/workspace',
      createdAt: NOW,
      lastOpenedAt: NOW,
      tabId: 'tab-1',
      providerSession: { key: 'session_id', id: 'empty-thread' },
      providerSessionLifecycle: 'pending_first_turn'
    }
    const prepareManagedCodexSession = vi.fn(async () => {
      agent.providerSession = { key: 'session_id', id: 'rebound-thread' }
      return 'rebound-thread'
    })
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: { getManagedAgentInstances: () => [agent] },
      nativeSessionAdapters: new Map([['codex', harness.adapter]]),
      prepareManagedCodexSession,
      now: () => new Date(NOW)
    })
    try {
      const run = await authority.run(nativeRunInput())
      expect(run.status).toBe('completed')
      expect(prepareManagedCodexSession).toHaveBeenCalledExactlyOnceWith('agent-1')
      expect(harness.sendWithReceipt).toHaveBeenCalledWith(
        expect.objectContaining({ agent: 'codex', sessionId: 'rebound-thread' }),
        'Return NATIVE_WORKFLOW_OK'
      )
    } finally {
      db.close()
    }
  })

  it('does not admit a workflow when pending Codex identity cannot be recovered', async () => {
    const db = new OrchestrationDb(':memory:')
    const agent: ManagedAgentInstance = {
      id: 'agent-1',
      system: 'codex',
      displayName: 'Codex Agent',
      workspaceId: 'global-floating-terminal',
      workspacePath: '/tmp/workspace',
      createdAt: NOW,
      lastOpenedAt: NOW,
      tabId: 'tab-1',
      providerSession: { key: 'session_id', id: 'uncertain-thread' },
      providerSessionLifecycle: 'dispatching'
    }
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: { getManagedAgentInstances: () => [agent] },
      nativeSessionAdapters: new Map([['codex', providerHarness().adapter]]),
      prepareManagedCodexSession: vi.fn(async () => {
        throw new Error('managed_codex_first_turn_unconfirmed')
      })
    })
    try {
      await expect(authority.startPrepared(nativeRunInput())).rejects.toThrow(
        'managed_codex_first_turn_unconfirmed'
      )
      expect(db.listRuns({ limit: 10 }).runs.filter((run) => run.legacy === 0)).toHaveLength(0)
    } finally {
      db.close()
    }
  })

  it('executes one provider turn with native Run, Task, Dispatch, and terminal ownership', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = providerHarness()
    const persistProviderResult = vi.fn()
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]]),
      persistProviderResult,
      now: () => new Date(NOW)
    })

    try {
      const input = nativeRunInput()
      const run = await authority.run(input)

      expect(run).toMatchObject({
        workflowRunId: 'workflow-native-run-1',
        correlationId: 'workflow-native-correlation-1',
        status: 'completed',
        nodes: [
          {
            nodeId: 'task',
            kind: 'task',
            status: 'completed',
            attempts: 1,
            taskId: expect.stringMatching(/^task_/),
            runId: expect.stringMatching(/^run_/),
            resultRefs: [
              expect.objectContaining({
                kind: 'provider_message',
                provider: 'grok',
                sessionId: 'provider-session-1',
                messageId: 'provider-message-1'
              })
            ]
          }
        ]
      })
      const identity = authority.getExecutionIdentity(run.workflowRunId)
      expect(identity).toEqual({
        nativeRunId: run.nodes[0]!.runId,
        correlationId: run.correlationId,
        definitionVersion: run.definitionVersion,
        executionPlanHash: run.executionPlanHash
      })
      if (identity) {
        identity.nativeRunId = 'mutated-copy'
      }
      expect(authority.getExecutionIdentity(run.workflowRunId)?.nativeRunId).toBe(
        run.nodes[0]!.runId
      )
      const task = db.getTask(run.nodes[0]!.taskId!)!
      expect(task.status).toBe('completed')
      expect(db.getDispatchContext(task.id)?.status).toBe('completed')
      const completion = authority.getNodeExecutionIdentity(run.workflowRunId, 'task')?.completion
      expect(completion).toMatchObject({
        dispatchId: run.nodes[0]!.dispatchId,
        turnId: JSON.parse(task.result!).turnId,
        resultRef: run.nodes[0]!.resultRefs![0]
      })
      expect(
        new NativeWorkflowExecutionBindingRepository(db).getNodeIdentity(run.workflowRunId, 'task')
          ?.completion
      ).toEqual(completion)
      expect(
        db.listRuns({ limit: 10 }).runs.filter((candidate) => candidate.legacy === 0)
      ).toHaveLength(1)
      expect(persistProviderResult).toHaveBeenCalledTimes(1)

      const replay = await authority.run(input)
      expect(replay).toEqual(run)
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(1)
    } finally {
      db.close()
    }
  })

  it('fails closed before native writes when a deferred binding has no data plane', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = providerHarness()
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]]),
      now: () => new Date(NOW)
    })
    const base = definition()
    const published: WorkflowDefinitionV2 = {
      ...base,
      nodes: base.nodes.map((node) => {
        if (node.id !== 'task' || node.type !== 'agent_task') {
          return node
        }
        return {
          ...node,
          config: {
            ...node.config,
            promptTemplate: 'Use source {{source}}',
            bindings: {
              source: {
                kind: 'artifact' as const,
                artifactId: 'artifact-1',
                sha256: 'a'.repeat(64)
              }
            }
          }
        }
      })
    }

    try {
      await expect(authority.run(nativeRunInput(1, published))).rejects.toThrow(
        'workflow_native_data_plane_unavailable'
      )
      expect(db.listRuns({ limit: 10 }).runs.filter((run) => run.legacy === 0)).toEqual([])
      expect(harness.sendWithReceipt).not.toHaveBeenCalled()
    } finally {
      db.close()
    }
  })

  it('fails the native Task without creating a legacy execution record when provider receipt fails', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = providerHarness(new Error('provider_terminal_failure'))
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]]),
      now: () => new Date(NOW)
    })

    try {
      const run = await authority.run(nativeRunInput())
      expect(run.status).toBe('failed')
      expect(run.nodes[0]).toMatchObject({
        status: 'failed',
        failureReason: 'provider_terminal_failure'
      })
      expect(db.getTask(run.nodes[0]!.taskId!)?.status).toBe('failed')
      expect(authority.list()).toEqual([run])
      expect(authority.get(run.workflowRunId)).toEqual(run)
    } finally {
      db.close()
    }
  })

  it('rejects a replay whose durable Workflow identity changed', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = providerHarness()
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]]),
      now: () => new Date(NOW)
    })

    try {
      const input = nativeRunInput()
      await authority.run(input)
      await expect(
        authority.run({
          ...input,
          request: { ...input.request, correlationId: 'different-correlation' }
        })
      ).rejects.toThrow('workflow_native_run_identity_conflict')
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(1)
    } finally {
      db.close()
    }
  })

  it('does not complete the native Task when result persistence cannot be verified', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = providerHarness()
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]]),
      persistProviderResult: () => {
        throw new Error('result_persistence_unverified')
      },
      now: () => new Date(NOW)
    })

    try {
      const run = await authority.run(nativeRunInput())
      expect(run).toMatchObject({
        status: 'failed',
        nodes: [{ status: 'failed', failureReason: 'result_persistence_unverified' }]
      })
      expect(db.getTask(run.nodes[0]!.taskId!)?.status).toBe('failed')
    } finally {
      db.close()
    }
  })

  it('fails closed before native writes when retry lacks a pre-send guard', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = providerHarness()
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]]),
      now: () => new Date(NOW)
    })

    try {
      await expect(authority.run(nativeRunInput(2))).rejects.toThrow(
        'workflow_native_retry_guard_unavailable'
      )
      expect(db.listRuns({ limit: 10 }).runs.filter((run) => run.legacy === 0)).toEqual([])
      expect(harness.sendWithReceipt).not.toHaveBeenCalled()
    } finally {
      db.close()
    }
  })

  it('admits a fan-in graph now that native aggregation has its own contract and proof', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = providerHarness()
    const kernel = new CollaborationKernelRepository(':memory:')
    const fanInDataPlane = new WorkflowDataPlane({
      repository: kernel,
      agents: { getManagedAgentInstances: () => [] },
      now: () => NOW
    })
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]]),
      // Why the fan-in case composes the same way production does, and the others do not: a
      // fan-in Task reads its inputs' result refs out of the kernel, so it needs both the data
      // plane that serves them and the persistence callback that wrote them. Composed without
      // either, this case blocked with `workflow_native_fan_in_data_plane_unavailable` and then
      // with `fan_in_materialization_failed:workflow_result_ref_not_found` — and the first
      // version of the assertion ("not failed") passed straight through both.
      workflowDataPlane: fanInDataPlane,
      ...nativeWorkflowOutputPersistence({ repository: kernel, dataPlane: fanInDataPlane }),
      now: () => new Date(NOW)
    })

    try {
      // The mapper accepted fan-in structurally all along; the only thing refusing it was the
      // admission policy, and the policy's precondition — no native contract, no proof — no
      // longer holds. So the run must now start, with one Task per node in the graph.
      // Why the terminal state is asserted and not just admission: `run()` awaits the drive it
      // started, so "it started" and "it finished" are both observable here. A graph that is
      // admitted and then stalls would be invisible to an admission-only assertion, which is the
      // whole reason the real-provider canary exists for the shapes that matter most.
      const run = await authority.run(nativeRunInputFor(fanInGraph()))
      expect(run.status).toBe('completed')
      // Why the task ids are asserted rather than the binding's bound/unbound split: the drive
      // starts as soon as `run` returns, so how far it has bound nodes is timing, not contract.
      // What admission owes the run is a *complete* mapping — every graph node has its own
      // native Task, so no node is left with nowhere to record its work.
      const bindings = new NativeWorkflowExecutionBindingRepository(db).get(run.workflowRunId)
      expect(bindings?.nodes.map((node) => node.native_task_id)).toEqual([
        ...new Set(bindings?.nodes.map((node) => node.native_task_id))
      ])
      expect(bindings?.nodes).toHaveLength(3)
    } finally {
      db.close()
    }
  })

  it('admits a multi-task chain graph', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = providerHarness()
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]]),
      now: () => new Date(NOW)
    })

    try {
      // A chain is the shape the single-task gate refused by name. It is now the ordinary case:
      // `driveRun` walks it node by node, and the node-to-node drive is what the multi-node
      // real-provider canary exercised end to end. Both nodes must actually run, in order.
      const run = await authority.run(nativeRunInputFor(chainGraph()))

      expect(run.status).toBe('completed')
      expect(run.nodes.map((node) => [node.nodeId, node.status])).toEqual([
        ['first', 'completed'],
        ['second', 'completed']
      ])
    } finally {
      db.close()
    }
  })

  it('admits an approval-only graph, which has no task node to resolve', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = providerHarness()
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]]),
      now: () => new Date(NOW)
    })

    try {
      // Why this shape matters: an approval-only workflow is a legitimate "ask a human, then
      // stop" flow, and it has no task node at all. The entry-node resolution must therefore
      // be conditional rather than assumed, or this graph would crash on a missing node.
      const run = await authority.run(nativeRunInputFor(approvalGraph()))

      // Why `waiting_approval` is the expected terminal state here: the drive runs to quiescence,
      // which for a graph whose only node is a gate means parked with a real gate id. Asserting
      // `completed` would assert that a human decision happened without anyone making it.
      expect(run.status).toBe('waiting_approval')
      expect(run.nodes[0]?.approvalId).toBeTruthy()
      const bindings = new NativeWorkflowExecutionBindingRepository(db).get(run.workflowRunId)
      expect(bindings?.nodes).toHaveLength(1)
      expect(bindings?.nodes[0]?.execution).toBeNull()
    } finally {
      db.close()
    }
  })
})

function fanInGraph(): {
  nodes: WorkflowDefinitionV2['nodes']
  edges: WorkflowDefinitionV2['edges']
} {
  return {
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      agentTaskNode('left'),
      agentTaskNode('right'),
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
    edges: [
      {
        id: 'start-left',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'left', port: 'input' }
      },
      {
        id: 'start-right',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'right', port: 'input' }
      },
      {
        id: 'left-merge',
        source: { nodeId: 'left', port: 'result' },
        target: { nodeId: 'merge', port: 'input' }
      },
      {
        id: 'right-merge',
        source: { nodeId: 'right', port: 'result' },
        target: { nodeId: 'merge', port: 'input' }
      },
      {
        id: 'merge-end',
        source: { nodeId: 'merge', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
}

function approvalGraph(): {
  nodes: WorkflowDefinitionV2['nodes']
  edges: WorkflowDefinitionV2['edges']
} {
  return {
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'gate',
        type: 'approval',
        typeVersion: 1,
        title: 'Gate',
        config: { prompt: 'Approve?' }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'start-gate',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'gate', port: 'input' }
      },
      {
        id: 'gate-end',
        source: { nodeId: 'gate', port: 'approved' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
}

function chainGraph(): {
  nodes: WorkflowDefinitionV2['nodes']
  edges: WorkflowDefinitionV2['edges']
} {
  return {
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      agentTaskNode('first'),
      agentTaskNode('second'),
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'start-first',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'first', port: 'input' }
      },
      {
        id: 'first-second',
        source: { nodeId: 'first', port: 'result' },
        target: { nodeId: 'second', port: 'input' }
      },
      {
        id: 'second-end',
        source: { nodeId: 'second', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
}

function agentTaskNode(id: string): WorkflowDefinitionV2['nodes'][number] {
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

function nativeRunInputFor(graph: {
  nodes: WorkflowDefinitionV2['nodes']
  edges: WorkflowDefinitionV2['edges']
}) {
  const base = definition()
  const published: WorkflowDefinitionV2 = { ...base, nodes: graph.nodes, edges: graph.edges }
  const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
  const plan = compiler.compile(published)
  return {
    request: {
      workflowId: published.workflowId,
      version: published.version,
      workflowRunId: 'workflow-native-run-1',
      correlationId: 'workflow-native-correlation-1',
      executionAuthority: 'native_orchestration' as const
    },
    published: { definition: published, planHash: plan.planHash, publishedAt: NOW },
    plan
  }
}

function providerHarness(failure?: Error): {
  adapter: NativeSessionAdapter
  sendWithReceipt: ReturnType<typeof vi.fn>
} {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  // Why the ids are derived per call rather than fixed: two turns in one run must not write the
  // same provider message id, or the second one collides in the kernel and the run fails with
  // `collaboration_reference_conflict` — which is what happened the first time this harness drove
  // a graph with parallel branches. The first turn still owns `-1`, so the single-task cases keep
  // asserting the exact ids they always did.
  let turns = 0
  const sendWithReceipt = vi.fn(async (binding: NativeSessionBinding) => {
    if (failure) {
      throw failure
    }
    turns += 1
    const message = {
      id: `provider-message-${turns}`,
      role: 'assistant',
      blocks: [{ type: 'text', text: 'NATIVE_WORKFLOW_OK' }],
      timestamp: Date.parse(NOW),
      source: 'transcript',
      turnId: `provider-turn-${turns}`
    } as NativeChatMessage
    for (const listener of listeners) {
      listener({ binding, message })
    }
    return { turnId: `provider-turn-${turns}` }
  })
  const adapter = {
    capabilities: {},
    exactSessionTurn: true,
    sendWithReceipt,
    onEvent(listener: (event: NativeSessionEvent) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  } as unknown as NativeSessionAdapter
  return { adapter, sendWithReceipt }
}

function agentRegistry(): { getManagedAgentInstances(): ManagedAgentInstance[] } {
  return {
    getManagedAgentInstances: () => [
      {
        id: 'agent-1',
        system: 'grok',
        displayName: 'Grok Agent',
        workspaceId: 'global-floating-terminal',
        workspacePath: '/tmp/workspace',
        createdAt: NOW,
        lastOpenedAt: NOW,
        tabId: 'tab-1',
        launchModel: 'agent-gateway-auto',
        providerSession: { key: 'conversation_id', id: 'provider-session-1' }
      }
    ]
  }
}

function nativeRunInput(maxAttempts = 1, definitionOverride?: WorkflowDefinitionV2) {
  const published = definitionOverride ?? definition(maxAttempts)
  const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
  const plan = compiler.compile(published)
  return {
    request: {
      workflowId: published.workflowId,
      version: published.version,
      workflowRunId: 'workflow-native-run-1',
      correlationId: 'workflow-native-correlation-1',
      executionAuthority: 'native_orchestration' as const
    },
    published: { definition: published, planHash: plan.planHash, publishedAt: NOW },
    plan
  }
}

function definition(maxAttempts = 1): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId: 'workflow-native-1',
    version: 1,
    lifecycle: 'published',
    title: 'Native provider workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'task',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Run provider',
        config: {
          target: { mode: 'fixed_agent', agentId: 'agent-1' },
          promptTemplate: 'Return NATIVE_WORKFLOW_OK',
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts, backoff: 'none' },
          legacyWorkspaceId: 'global-floating-terminal'
        }
      },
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
    createdAt: NOW,
    updatedAt: NOW
  }
}
