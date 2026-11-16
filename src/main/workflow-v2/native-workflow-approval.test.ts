import { describe, expect, it, vi } from 'vitest'

import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type {
  JsonValue,
  WorkflowDefinitionV2,
  WorkflowEdgeDefinitionV2,
  WorkflowNodeDefinitionV2
} from '../../shared/agent-studio/workflow-v2-types'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { adaptWorkflowV2ToV1 } from './workflow-v2-runtime-adapter'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import {
  materializeNativeWorkflowTaskGraph,
  planNativeWorkflowTaskGraph
} from './native-workflow-task-graph'
import { openNativeApprovalGate } from './native-workflow-approval'
import { NativeWorkflowExecutionAuthority } from './native-workflow-execution-authority'
import { NativeWorkflowExecutionBindingRepository } from './native-workflow-execution-binding-repository'

const NOW = '2026-09-19T12:00:00.000Z'
const WORKSPACE = 'global-floating-terminal'
const AGENT = 'agent-1'
const SESSION = 'provider-session-1'
const RUN_ID = 'workflow-native-approval'

const STRUCTURED_SCHEMA = {
  type: 'object',
  properties: { label: { type: 'string' } },
  required: ['label']
}

/**
 * Approval semantics on the native path, driven through the production authority.
 *
 * Why `driveRun` and not `run`: `start()` still refuses a graph containing an approval node, so
 * the only way to put a real gate behind one is to drive a run whose binding the authority did
 * not create itself — the same route the multi-node and fan-in proofs take.
 */
describe('NativeWorkflowExecutionAuthority approval nodes', () => {
  it('parks an approval node on a decision gate instead of dispatching it', async () => {
    const harness = createHarness('chain')

    try {
      const drive = await harness.authority.driveRun(RUN_ID)

      // The node's work is a human decision, so no provider turn is ever opened for it.
      expect(drive.dispatched).toEqual([])
      expect(harness.sendWithReceipt).not.toHaveBeenCalled()
      expect(harness.task('gate').status).toBe('blocked')
      expect(harness.gates('gate')).toMatchObject([
        { status: 'pending', question: 'Approve?', resolution: null }
      ])
      expect(harness.dispatchCount('gate')).toBe(0)
      expect(harness.workerDispatchCount()).toBe(0)
      // Why this is the proof that no session was invented: the binding row is written with every
      // node unbound, so a non-null `execution` could only come from a provider turn.
      expect(harness.bindingNode('gate').execution).toBeNull()
      // A consumer of an undecided approval node cannot be ready.
      expect(harness.task('after').status).toBe('pending')

      const run = harness.authority.get(RUN_ID)!
      expect(run.status).toBe('waiting_approval')
      expect(run.nodes).toEqual([
        expect.objectContaining({
          nodeId: 'gate',
          kind: 'approval',
          status: 'waiting_approval',
          attempts: 0,
          approvalId: expect.stringMatching(/^gate_/)
        }),
        expect.objectContaining({ nodeId: 'after', kind: 'task', status: 'queued' })
      ])
    } finally {
      harness.close()
    }
  })

  it('completes an approved node and dispatches its consumer', async () => {
    const harness = createHarness('chain')

    try {
      await harness.authority.driveRun(RUN_ID)
      const run = await harness.authority.resolveApproval({
        workflowRunId: RUN_ID,
        nodeId: 'gate',
        actorId: 'user-1',
        decision: 'approve'
      })

      expect(harness.task('gate').status).toBe('completed')
      expect(harness.gates('gate')).toMatchObject([
        { status: 'resolved', resolution: 'approve:user-1' }
      ])
      // Why the actor and time come back out of the gate: the store has no `resolved_by` column,
      // so the decision is the only durable record of who approved.
      expect(run.nodes[0]).toMatchObject({
        status: 'completed',
        approvedBy: 'user-1',
        approvedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
      })
      // Approving is what makes the consumer runnable, and nothing else in the authority drives
      // it — so a completed consumer is the proof that the decision re-drove the run.
      expect(run.status).toBe('completed')
      expect(harness.task('after').status).toBe('completed')
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(1)
    } finally {
      harness.close()
    }
  })

  it('fails a rejected node and never dispatches its consumer', async () => {
    const harness = createHarness('chain')

    try {
      await harness.authority.driveRun(RUN_ID)
      const run = await harness.authority.resolveApproval({
        workflowRunId: RUN_ID,
        nodeId: 'gate',
        actorId: 'user-2',
        decision: 'reject'
      })

      expect(harness.task('gate').status).toBe('failed')
      expect(harness.gates('gate')).toMatchObject([
        { status: 'resolved', resolution: 'reject:user-2' }
      ])
      expect(run.status).toBe('failed')
      // Legacy parity: `workflow-approval-actions` records the same reason for a rejection.
      expect(run.nodes[0]).toMatchObject({
        status: 'failed',
        failureReason: 'rejected_by_user-2'
      })
      expect(harness.task('after').status).toBe('pending')
      expect(harness.sendWithReceipt).not.toHaveBeenCalled()
    } finally {
      harness.close()
    }
  })

  it('refuses a second decision so a decided node cannot be re-opened', async () => {
    const harness = createHarness('chain')

    try {
      await harness.authority.driveRun(RUN_ID)
      await harness.authority.resolveApproval({
        workflowRunId: RUN_ID,
        nodeId: 'gate',
        actorId: 'user-1',
        decision: 'approve'
      })
      const gateId = harness.gates('gate')[0]!.id

      // The node has no pending gate any more, so the decision entry point refuses by name.
      await expect(
        harness.authority.resolveApproval({
          workflowRunId: RUN_ID,
          nodeId: 'gate',
          actorId: 'user-2',
          decision: 'reject'
        })
      ).rejects.toThrow('workflow_approval_not_pending')

      // Why the store itself must refuse: `completed -> ready` is a legal edge, so re-resolving
      // would hand a finished Task back to whoever dispatches it.
      expect(() => harness.db.resolveGate(gateId, 'reject:user-2')).toThrowError(
        expect.objectContaining({ code: 'lifecycle_conflict' })
      )
      // Repeating the same decision is a caller retrying, so it is answered and changes nothing.
      expect(harness.db.resolveGate(gateId, 'approve:user-1')?.status).toBe('resolved')
      expect(harness.task('gate').status).toBe('completed')
    } finally {
      harness.close()
    }
  })

  it('fails only the node when a second gate would have to be opened', async () => {
    const harness = createHarness('chain')

    try {
      await harness.authority.driveRun(RUN_ID)
      const gateTaskId = harness.taskId('gate')
      // Force the state a failed settlement would leave behind: the Task is dispatchable again
      // while a decision is already on record.
      harness.db.updateTaskStatus(gateTaskId, 'ready')

      const drive = await harness.authority.driveRun(RUN_ID)

      expect(() =>
        openNativeApprovalGate(harness.db, { taskId: gateTaskId, prompt: 'Approve?' })
      ).toThrow('workflow_native_approval_gate_conflict')
      // Why the drive still returns: the failure is scoped to the node, so a sibling that can
      // still make progress is not stranded.
      expect(drive.dispatched).toEqual([])
      expect(harness.task('gate').status).toBe('failed')
      expect(harness.task('gate').result).toContain('workflow_native_approval_gate_conflict')
    } finally {
      harness.close()
    }
  })

  it('cancels a run waiting for approval without leaving a pending gate', async () => {
    const harness = createHarness('only')

    try {
      await harness.authority.driveRun(RUN_ID)
      expect(harness.authority.get(RUN_ID)?.status).toBe('waiting_approval')

      const run = await harness.authority.cancel({ workflowRunId: RUN_ID, actorId: 'user-4' })

      // Why not `failed`: a parked approval node never had a provider turn, so nothing was lost
      // and no target was missing — reporting one would be false.
      expect(run.status).toBe('cancelled')
      expect(run.nodes[0]).toMatchObject({ status: 'cancelled' })
      // Why the gate must not stay pending: the attention surface reads every pending gate, so an
      // abandoned run would keep asking a question it has given up on.
      expect(harness.gates('gate')).toMatchObject([
        { status: 'resolved', resolution: 'cancelled_by_user-4' }
      ])
      expect(harness.db.listGates({ status: 'pending' })).toEqual([])
    } finally {
      harness.close()
    }
  })

  it('leaves a run waiting for approval untouched by restart reconciliation', async () => {
    const harness = createHarness('only')

    try {
      await harness.authority.driveRun(RUN_ID)

      // Why: reconciliation fails the runs whose provider turn a restart interrupted, and an
      // approval node never had one — so a decision can still arrive after a restart. The run
      // is also resumable: its blocked Task holds no lost turn, so a fresh drive can only
      // re-park it on its gate, never re-ask a settled one.
      expect(harness.authority.reconcileInterruptedRuns()).toEqual({
        failedWorkflowRunIds: [],
        unchangedWorkflowRunIds: [RUN_ID],
        uncertainWorkflowRunIds: [],
        resumableWorkflowRunIds: [RUN_ID]
      })
      expect(harness.authority.get(RUN_ID)?.status).toBe('waiting_approval')
    } finally {
      harness.close()
    }
  })

  it('refuses a decision past the declared deadline and stops the run waiting', async () => {
    const clock = { at: new Date(NOW) }
    const harness = createHarness('chain', {
      approvalExpiresInMs: 60_000,
      now: () => clock.at
    })

    try {
      await harness.authority.driveRun(RUN_ID)
      const gate = harness.gates('gate')[0]!
      expect(gate.status).toBe('pending')

      // Why the gate's own creation time: the declared delay starts when the question is asked,
      // which is the only instant the author could have been describing.
      clock.at = new Date(Date.parse(gate.created_at) + 60_000)
      await expect(
        harness.authority.resolveApproval({
          workflowRunId: RUN_ID,
          nodeId: 'gate',
          actorId: 'user-9',
          decision: 'approve'
        })
      ).rejects.toThrow('workflow_approval_expired')

      // Why the gate must not stay pending: the attention surface reads every pending gate, so an
      // expired question nobody writes down keeps asking for an answer the authority refuses.
      expect(harness.db.listGates({ status: 'pending' })).toEqual([])
      expect(harness.task('gate').status).toBe('failed')
      expect(harness.task('gate').result).toContain('workflow_approval_expired')
      expect(harness.authority.get(RUN_ID)?.status).toBe('failed')
      expect(harness.sendWithReceipt).not.toHaveBeenCalled()
    } finally {
      harness.close()
    }
  })

  it('still accepts a decision the declared delay covers', async () => {
    const clock = { at: new Date(NOW) }
    const harness = createHarness('only', { approvalExpiresInMs: 60_000, now: () => clock.at })

    try {
      await harness.authority.driveRun(RUN_ID)
      const gate = harness.gates('gate')[0]!
      clock.at = new Date(Date.parse(gate.created_at) + 59_000)

      const run = await harness.authority.resolveApproval({
        workflowRunId: RUN_ID,
        nodeId: 'gate',
        actorId: 'user-9',
        decision: 'approve'
      })

      expect(run.status).toBe('completed')
      expect(harness.gates('gate')).toMatchObject([
        { status: 'resolved', resolution: 'approve:user-9' }
      ])
    } finally {
      harness.close()
    }
  })
})

/**
 * `only` is `start → gate → end`, `chain` is `start → gate → after → end`.
 *
 * Why both: the cancel proof needs a run whose every node is the approval node, because a
 * sibling that was never dispatched still reports `workflow_native_cancel_target_unavailable`
 * and would make the run `failed` rather than `cancelled`.
 */
function createHarness(
  shape: 'only' | 'chain',
  options: { approvalExpiresInMs?: number; now?: () => Date } = {}
) {
  const db = new OrchestrationDb(':memory:')
  const provider = providerHarness()
  const persistProviderResult = vi.fn()

  const published = definition(RUN_ID, shape, options.approvalExpiresInMs)
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(published)
  const adapted = adaptWorkflowV2ToV1(published, plan)
  const graph = planNativeWorkflowTaskGraph(adapted, plan)
  const run = db.createRun({
    objective: RUN_ID,
    coordinatorHandle: `studio-workflow:${RUN_ID}`,
    coordinatorPaneKey: `studio-workflow:${RUN_ID}`
  })
  const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)
  new NativeWorkflowExecutionBindingRepository(db).insert({
    workflow_run_id: RUN_ID,
    correlation_id: `${RUN_ID}:correlation`,
    definition_version: published.version,
    execution_plan_hash: plan.planHash,
    definition_json: JSON.stringify(adapted),
    native_run_id: run.id,
    created_at: NOW,
    nodes: graph.nodes.map((node) => ({
      node_id: node.nodeId,
      ordinal: node.order,
      native_task_id: taskIdOf(node.nodeId),
      execution: null
    }))
  })

  const authority = new NativeWorkflowExecutionAuthority({
    orchestrationDb: db,
    agents: agentRegistry(),
    nativeSessionAdapters: new Map([['grok', provider.adapter]]),
    persistProviderResult,
    now: options.now ?? (() => new Date(NOW))
  })

  function taskIdOf(nodeId: string): string {
    const id = materialized.taskIdByNodeId.get(nodeId)
    if (!id) {
      throw new Error(`unmapped node ${nodeId}`)
    }
    return id
  }

  return {
    db,
    authority,
    sendWithReceipt: provider.sendWithReceipt,
    taskId: taskIdOf,
    task(nodeId: string) {
      const task = db.getTask(taskIdOf(nodeId))
      if (!task) {
        throw new Error(`missing task ${nodeId}`)
      }
      return task
    },
    gates(nodeId: string) {
      return db.listGates({ taskId: taskIdOf(nodeId) })
    },
    bindingNode(nodeId: string) {
      const node = new NativeWorkflowExecutionBindingRepository(db)
        .get(RUN_ID)
        ?.nodes.find((entry) => entry.node_id === nodeId)
      if (!node) {
        throw new Error(`missing binding node ${nodeId}`)
      }
      return node
    },
    dispatchCount: (nodeId: string) =>
      (
        db.db
          .prepare('SELECT COUNT(*) AS count FROM dispatch_contexts WHERE task_id = ?')
          .get(taskIdOf(nodeId)) as { count: number }
      ).count,
    workerDispatchCount: () =>
      (db.db.prepare('SELECT COUNT(*) AS count FROM worker_dispatches').get() as { count: number })
        .count,
    close: () => db.close()
  }
}

/** Each send gets its own turn id, so two concurrent turns cannot be confused for one. */
function providerHarness(): {
  adapter: NativeSessionAdapter
  sendWithReceipt: ReturnType<typeof vi.fn>
} {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  let sends = 0
  const sendWithReceipt = vi.fn(async (binding: NativeSessionBinding) => {
    sends += 1
    const turnId = `provider-turn-${sends}`
    const message = {
      id: `provider-message-${sends}`,
      role: 'assistant',
      blocks: [{ type: 'text', text: JSON.stringify({ label: 'ok' }) }],
      timestamp: Date.parse(NOW),
      source: 'transcript',
      turnId
    } as NativeChatMessage
    for (const listener of listeners) {
      listener({ binding, message })
    }
    return { turnId }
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
  return { getManagedAgentInstances: () => [managedAgent(AGENT, SESSION)] }
}

function managedAgent(id: string, sessionId: string): ManagedAgentInstance {
  return {
    id,
    system: 'grok',
    displayName: `Grok Agent ${id}`,
    workspaceId: WORKSPACE,
    workspacePath: '/tmp/workspace',
    createdAt: NOW,
    lastOpenedAt: NOW,
    tabId: `tab-${id}`,
    providerSession: { key: 'conversation_id', id: sessionId }
  }
}

function definition(
  workflowId: string,
  shape: 'only' | 'chain',
  approvalExpiresInMs?: number
): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId,
    version: 1,
    lifecycle: 'published',
    title: 'Native approval workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      start(),
      approval(approvalExpiresInMs),
      ...(shape === 'chain' ? [agentTask('after')] : []),
      end()
    ],
    edges: [
      edge('start', 'output', 'gate', 'input'),
      ...(shape === 'chain'
        ? [edge('gate', 'approved', 'after', 'input'), edge('after', 'result', 'end', 'input')]
        : [edge('gate', 'approved', 'end', 'input')])
    ],
    createdAt: NOW,
    updatedAt: NOW
  }
}

function approval(expiresInMs?: number): WorkflowNodeDefinitionV2 {
  return {
    id: 'gate',
    type: 'approval',
    typeVersion: 1,
    title: 'gate',
    config: { prompt: 'Approve?', ...(expiresInMs === undefined ? {} : { expiresInMs }) }
  }
}

function agentTask(id: string): WorkflowNodeDefinitionV2 {
  return {
    id,
    type: 'agent_task',
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'fixed_agent', agentId: AGENT },
      promptTemplate: `Run ${id}`,
      bindings: {} as Record<string, JsonValue>,
      output: { mode: 'structured', schema: STRUCTURED_SCHEMA },
      retryPolicy: { maxAttempts: 1, backoff: 'none' },
      legacyWorkspaceId: WORKSPACE
    }
  }
}

function start(): WorkflowNodeDefinitionV2 {
  return { id: 'start', type: 'start', typeVersion: 1, title: 'start', config: {} }
}

function end(): WorkflowNodeDefinitionV2 {
  return { id: 'end', type: 'end', typeVersion: 1, title: 'end', config: {} }
}

function edge(
  source: string,
  sourcePort: string,
  target: string,
  targetPort: string
): WorkflowEdgeDefinitionV2 {
  return {
    id: `${source}:${sourcePort}->${target}:${targetPort}`,
    source: { nodeId: source, port: sourcePort },
    target: { nodeId: target, port: targetPort }
  }
}
