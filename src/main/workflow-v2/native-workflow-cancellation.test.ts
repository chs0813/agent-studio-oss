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
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { LegacyNativeWorkflowFixture } from './legacy-native-workflow.fixture'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import {
  NativeWorkflowExecutionBindingRepository,
  type NativeWorkflowExecutionBinding
} from './native-workflow-execution-binding-repository'
import { NativeWorkflowTurnRegistry } from './native-workflow-active-turns'
import { cancelNativeWorkflowRun } from './native-workflow-cancellation'
import { executeNativeWorkflowProviderTurn } from './native-workflow-provider-turn'
import { adaptWorkflowV2ToV1 } from './workflow-v2-runtime-adapter'
import {
  materializeNativeWorkflowTaskGraph,
  planNativeWorkflowTaskGraph
} from './native-workflow-task-graph'

describe('native Workflow cancellation', () => {
  it('returns a running projection before provider terminal so UI cancellation is reachable', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = cancellableProviderHarness()
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]])
    })

    try {
      const started = authority.start(nativeRunInput())
      expect(started.status).toBe('running')
      expect(started.nodes[0]).toMatchObject({ status: 'running', attempts: 1 })

      const cancelled = await authority.cancel({
        workflowRunId: started.workflowRunId,
        actorId: 'studio:local-user'
      })
      expect(cancelled.status).toBe('cancelled')
      expect(harness.abort).toHaveBeenCalledTimes(1)
      expect(harness.sendWithReceipt).not.toHaveBeenCalled()
      await expect(authority.run(nativeRunInput())).resolves.toMatchObject({
        status: 'cancelled'
      })
    } finally {
      db.close()
    }
  })

  it('aborts the exact active provider Session and projects native failure as cancellation', async () => {
    const db = new OrchestrationDb(':memory:')
    const harness = cancellableProviderHarness()
    const persistProviderResult = vi.fn()
    const authority = new LegacyNativeWorkflowFixture({
      orchestrationDb: db,
      agents: agentRegistry(),
      nativeSessionAdapters: new Map([['grok', harness.adapter]]),
      persistProviderResult
    })

    try {
      const runPromise = authority.run(nativeRunInput())
      await vi.waitFor(() => {
        expect(authority.get('workflow-native-run-1')?.status).toBe('running')
      })
      const cancelled = await authority.cancel({
        workflowRunId: 'workflow-native-run-1',
        actorId: 'studio:local-user'
      })
      const settled = await runPromise

      expect(cancelled.status).toBe('cancelled')
      expect(settled.status).toBe('cancelled')
      expect(harness.abort).toHaveBeenCalledWith(
        expect.objectContaining({ agent: 'grok', sessionId: 'provider-session-1' })
      )
      expect(db.getTask(cancelled.nodes[0]!.taskId!)).toMatchObject({
        status: 'failed',
        result: 'workflow_native_cancelled_by:studio:local-user'
      })
      expect(db.getDispatchContext(cancelled.nodes[0]!.taskId!)?.status).toBe('failed')
      expect(persistProviderResult).not.toHaveBeenCalled()
    } finally {
      db.close()
    }
  })

  it('cancels two in-flight nodes of one run, each on its own provider session', async () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const turns = new NativeWorkflowTurnRegistry()
    const run = parallelProviderRun(db, bindings)
    const left = cancellableProviderHarness()
    const right = cancellableProviderHarness()

    try {
      const inFlight = [
        { nodeId: 'left', adapter: left.adapter },
        { nodeId: 'right', adapter: right.adapter }
      ].map(({ nodeId, adapter }) => driveTurn({ db, run, turns, nodeId, adapter, maxAttempts: 1 }))

      // Why the wait: both turns must actually be in flight, or the assertions below
      // would also hold for a run that only ever had one node running.
      await vi.waitFor(() => {
        expect(left.sendWithReceipt).toHaveBeenCalledTimes(1)
        expect(right.sendWithReceipt).toHaveBeenCalledTimes(1)
      })

      const cancelled = await cancelNativeWorkflowRun(
        { workflowRunId: run.workflowRunId, actorId: 'studio:local-user' },
        { db, bindings, turns }
      )

      // Cancelling the run must reach every node, and each abort must name the session
      // that node's own binding row carries. A run-scoped turn map held only the node
      // that registered last, so the other node could not be aborted at all.
      expect(cancelled.status).toBe('cancelled')
      expect(left.abort).toHaveBeenCalledWith(
        expect.objectContaining({ agent: 'grok', sessionId: 'provider-left' })
      )
      expect(right.abort).toHaveBeenCalledWith(
        expect.objectContaining({ agent: 'grok', sessionId: 'provider-right' })
      )
      for (const nodeId of ['left', 'right']) {
        expect(db.getTask(run.taskId(nodeId))).toMatchObject({
          status: 'failed',
          result: 'workflow_native_cancelled_by:studio:local-user'
        })
      }
      await Promise.all(inFlight)

      // A settled turn leaves no entry behind for the run's other nodes or for its own
      // next attempt.
      expect(turns.findTurn(run.workflowRunId, 'left')).toBeUndefined()
      expect(turns.findTurn(run.workflowRunId, 'right')).toBeUndefined()
    } finally {
      db.close()
    }
  })

  it('discards a result that arrives after that node was cancelled', async () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const turns = new NativeWorkflowTurnRegistry()
    const run = parallelProviderRun(db, bindings)
    const answering = completingProviderHarness()

    try {
      const drive = driveTurn({
        db,
        run,
        turns,
        nodeId: 'left',
        adapter: answering.adapter,
        maxAttempts: 1
      })
      await vi.waitFor(() => expect(answering.sendWithReceipt).toHaveBeenCalledTimes(1))
      turns.requestCancellation(run.workflowRunId, 'left')
      answering.answer()
      await drive

      // The provider answered after this node's in-flight turn was cancelled, so its response
      // must not become the node's result. A run-scoped request could target the wrong sibling.
      expect(answering.sendWithReceipt).toHaveBeenCalledTimes(1)
      expect(db.getTask(run.taskId('left'))?.status).not.toBe('completed')
    } finally {
      db.close()
    }
  })

  it('preserves a durable terminal result when a provider answer arrives later', async () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const turns = new NativeWorkflowTurnRegistry()
    const run = parallelProviderRun(db, bindings)
    const answering = completingProviderHarness()
    const pending = driveTurn({
      db,
      run,
      turns,
      nodeId: 'left',
      adapter: answering.adapter,
      maxAttempts: 1
    })

    try {
      await vi.waitFor(() => expect(answering.sendWithReceipt).toHaveBeenCalledTimes(1))
      db.updateTaskStatus(run.taskId('left'), 'failed', 'durable-terminal-owner')
      answering.answer()
      await pending
      expect(db.getTask(run.taskId('left'))).toMatchObject({
        status: 'failed',
        result: 'durable-terminal-owner'
      })
    } finally {
      answering.answer()
      await pending
      db.close()
    }
  })

  it('spends a retry budget only where that node was not cancelled', async () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const turns = new NativeWorkflowTurnRegistry()
    const run = parallelProviderRun(db, bindings)
    const cancelled = guardedFailureHarness(true)
    const sibling = guardedFailureHarness()

    try {
      const cancelledDrive = driveTurn({
        db,
        run,
        turns,
        nodeId: 'left',
        adapter: cancelled.adapter,
        maxAttempts: 2
      })
      const siblingDrive = driveTurn({
        db,
        run,
        turns,
        nodeId: 'right',
        adapter: sibling.adapter,
        maxAttempts: 2
      })
      await vi.waitFor(() => expect(cancelled.sendWithReceipt).toHaveBeenCalledTimes(1))
      turns.requestCancellation(run.workflowRunId, 'left')
      cancelled.failBeforeSend()
      await Promise.all([cancelledDrive, siblingDrive])

      // Cancelling one in-flight, retryable attempt prevents its second attempt, while the
      // uncancelled sibling still spends the whole budget. A run-scoped request could affect both.
      expect(cancelled.sendWithReceipt).toHaveBeenCalledTimes(1)
      expect(sibling.sendWithReceipt).toHaveBeenCalledTimes(2)
      // The request belonged to that node's turn, so that turn's own settlement clears it
      // rather than leaving it to fail a later attempt of the same node.
      expect(turns.isCancellationRequested(run.workflowRunId, 'left')).toBe(false)
      expect(turns.isCancellationRequested(run.workflowRunId, 'right')).toBe(false)
    } finally {
      db.close()
    }
  })

  it('settles nodes that were never dispatched as cancelled instead of unavailable', async () => {
    // ②: a run whose nodes are still `pending` (nothing dispatched, no gate parked) has
    // nothing in flight, so cancelling it must project `cancelled` — the pre-X1 admission
    // gate made this shape unreachable, and multi-node runs make it a first-class case.
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const turns = new NativeWorkflowTurnRegistry()
    const run = parallelProviderRun(db, bindings)

    try {
      const cancelled = await cancelNativeWorkflowRun(
        { workflowRunId: run.workflowRunId, actorId: 'studio:local-user' },
        { db, bindings, turns }
      )

      expect(cancelled.status).toBe('cancelled')
      for (const nodeId of ['left', 'right']) {
        expect(db.getTask(run.taskId(nodeId))).toMatchObject({
          status: 'failed',
          result: 'workflow_native_cancelled_by:studio:local-user'
        })
      }
    } finally {
      db.close()
    }
  })

  it('keeps the named refusal for a dispatched node whose turn this process cannot see', async () => {
    // The post-restart shape: the Task is `dispatched`, but the in-memory turn registry is
    // empty (the process died and restarted). The provider may still be executing that turn,
    // so cancellation must not claim a proven `cancelled` terminal — it stays the named
    // refusal, and the run does not project as cancelled.
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const turns = new NativeWorkflowTurnRegistry()
    const run = parallelProviderRun(db, bindings)
    const harness = cancellableProviderHarness()

    try {
      driveTurn({
        db,
        run,
        turns,
        nodeId: 'left',
        adapter: harness.adapter,
        maxAttempts: 1
      })
      await vi.waitFor(() => {
        expect(harness.sendWithReceipt).toHaveBeenCalledTimes(1)
        expect(db.getTask(run.taskId('left'))?.status).toBe('dispatched')
      })

      // The restart: every in-memory turn is gone, only durable state remains.
      const restartedTurns = new NativeWorkflowTurnRegistry()
      const cancelled = await cancelNativeWorkflowRun(
        { workflowRunId: run.workflowRunId, actorId: 'studio:local-user' },
        { db, bindings, turns: restartedTurns }
      )

      expect(cancelled.status).not.toBe('cancelled')
      expect(db.getTask(run.taskId('left'))).toMatchObject({
        status: 'failed',
        result: 'workflow_native_cancel_target_unavailable'
      })
      // The sibling that never left `pending` is still cancelled cleanly.
      expect(db.getTask(run.taskId('right'))).toMatchObject({
        status: 'failed',
        result: 'workflow_native_cancelled_by:studio:local-user'
      })
      // Nothing was aborted: this process holds no session for the lost turn.
      expect(harness.abort).not.toHaveBeenCalled()
      // Why the in-flight turn is not awaited: it can never settle without an abort, and
      // this process (by construction of the restart shape) holds no session to abort with.
    } finally {
      db.close()
    }
  })

  it('blocks provider send when cancellation completes during adapter preparation', async () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const turns = new NativeWorkflowTurnRegistry()
    const run = parallelProviderRun(db, bindings)
    const provider = guardedFailureHarness()
    const preparation = Promise.withResolvers<void>()
    const providerRequest = vi.fn()
    provider.adapter.abort = vi.fn(async () => {})
    provider.adapter.sendWithReceipt = vi.fn(async (_binding, _prompt, options) => {
      await preparation.promise
      options?.beforeSend()
      providerRequest()
      return { turnId: 'cancelled-before-provider-send' }
    })
    const pending = driveTurn({
      db,
      run,
      turns,
      nodeId: 'left',
      adapter: provider.adapter,
      maxAttempts: 2
    })

    try {
      await vi.waitFor(() => expect(provider.adapter.sendWithReceipt).toHaveBeenCalledTimes(1))
      const cancelled = await cancelNativeWorkflowRun(
        { workflowRunId: run.workflowRunId, actorId: 'studio:local-user' },
        { db, bindings, turns }
      )
      expect(cancelled.status).toBe('cancelled')
      preparation.resolve()
      await pending
      expect(providerRequest).not.toHaveBeenCalled()
    } finally {
      preparation.resolve()
      await pending
      db.close()
    }
  })

  it('does not spend a provider retry when prompt resolution fails before send', async () => {
    const db = new OrchestrationDb(':memory:')
    const bindings = new NativeWorkflowExecutionBindingRepository(db)
    const turns = new NativeWorkflowTurnRegistry()
    const run = parallelProviderRun(db, bindings)
    const provider = guardedFailureHarness()
    const createDispatch = vi.spyOn(db, 'createDispatchContext')

    try {
      await driveTurn({
        db,
        run,
        turns,
        nodeId: 'left',
        adapter: provider.adapter,
        prompt: Promise.reject(new Error('workflow_native_prompt_unavailable')),
        maxAttempts: 2
      })

      expect(provider.sendWithReceipt).not.toHaveBeenCalled()
      expect(createDispatch).toHaveBeenCalledTimes(1)
      expect(db.getTask(run.taskId('left'))).toMatchObject({
        status: 'failed',
        result: 'workflow_native_prompt_unavailable'
      })
    } finally {
      createDispatch.mockRestore()
      db.close()
    }
  })
})

function cancellableProviderHarness(): {
  adapter: NativeSessionAdapter
  abort: ReturnType<typeof vi.fn>
  sendWithReceipt: ReturnType<typeof vi.fn>
} {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  let rejectTurn: ((reason: Error) => void) | undefined
  const sendWithReceipt = vi.fn(
    () =>
      new Promise<{ turnId: string }>((_resolve, reject) => {
        rejectTurn = reject
      })
  )
  const abort = vi.fn(async () => rejectTurn?.(new Error('native_cli_turn_interrupted')))
  const adapter = {
    capabilities: {},
    exactSessionTurn: true,
    sendWithReceipt,
    abort,
    onEvent(listener: (event: NativeSessionEvent) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  } as unknown as NativeSessionAdapter
  return { adapter, abort, sendWithReceipt }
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
        createdAt: '2026-09-16T05:00:00.000Z',
        lastOpenedAt: null,
        tabId: 'tab-1',
        launchModel: 'agent-gateway-auto',
        providerSession: { key: 'conversation_id', id: 'provider-session-1' }
      }
    ]
  }
}

function nativeRunInput() {
  const published = definition()
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(published)
  return {
    request: {
      workflowId: published.workflowId,
      version: 1,
      workflowRunId: 'workflow-native-run-1',
      correlationId: 'workflow-native-correlation-1',
      executionAuthority: 'native_orchestration' as const
    },
    published: { definition: published, planHash: plan.planHash },
    plan
  }
}

function definition(): WorkflowDefinitionV2 {
  const now = '2026-09-16T05:00:00.000Z'
  return {
    schemaVersion: 2,
    workflowId: 'workflow-native-1',
    version: 1,
    lifecycle: 'published',
    title: 'Cancellable workflow',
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
          promptTemplate: 'Wait for cancellation',
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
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
    createdAt: now,
    updatedAt: now
  }
}

const PARALLEL_NOW = '2026-09-16T06:00:00.000Z'

/**
 * Two sibling agent tasks under one start node, so a single run holds two nodes at once.
 *
 * Why `right` is a dead end: `end` accepts a single incoming edge and only a `fan_in` node
 * may converge several, but a `fan_in` node stays `pending` while its inputs run and would
 * then be a third cancel target with no turn of its own — a different concern. Leaving one
 * sibling unwired keeps this graph to exactly the two provider nodes under test.
 */
function parallelProviderRun(
  db: OrchestrationDb,
  bindings: NativeWorkflowExecutionBindingRepository
): {
  binding: NativeWorkflowExecutionBinding
  taskId: (nodeId: string) => string
  workflowRunId: string
} {
  const published = parallelDefinition()
  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(published)
  const adapted = adaptWorkflowV2ToV1(published, plan)
  const graph = planNativeWorkflowTaskGraph(adapted, plan)
  const run = db.createRun({
    objective: 'parallel cancellation',
    coordinatorHandle: 'studio-workflow:parallel',
    coordinatorPaneKey: 'studio-workflow:parallel'
  })
  const materialized = materializeNativeWorkflowTaskGraph(db, run.id, graph)
  const binding = bindings.insert({
    workflow_run_id: 'workflow-native-parallel-1',
    correlation_id: 'workflow-native-parallel-correlation-1',
    definition_version: published.version,
    execution_plan_hash: plan.planHash,
    definition_json: JSON.stringify(adapted),
    native_run_id: run.id,
    created_at: PARALLEL_NOW,
    nodes: graph.nodes.map((node) => ({
      node_id: node.nodeId,
      ordinal: node.order,
      native_task_id: taskId(node.nodeId),
      // Why each node carries its own session id: the cancel path must abort the session
      // the node's own binding row names, which is only observable if the two differ.
      execution: {
        target_agent_id: 'agent-1',
        provider: 'grok',
        provider_session_id: `provider-${node.nodeId}`
      }
    }))
  })

  function taskId(nodeId: string): string {
    const id = materialized.taskIdByNodeId.get(nodeId)
    if (!id) {
      throw new Error(`unmapped node ${nodeId}`)
    }
    return id
  }

  return { binding, taskId, workflowRunId: binding.workflow_run_id }
}

function parallelDefinition(): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId: 'workflow-native-parallel',
    version: 1,
    lifecycle: 'published',
    title: 'Parallel cancellable workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      parallelTask('left'),
      parallelTask('right'),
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
        id: 'left-end',
        source: { nodeId: 'left', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ],
    createdAt: PARALLEL_NOW,
    updatedAt: PARALLEL_NOW
  }
}

function parallelTask(id: string): WorkflowDefinitionV2['nodes'][number] {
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

/** Drives one node's provider turn exactly as the authority does, for one run binding. */
function driveTurn(input: {
  db: OrchestrationDb
  run: { binding: NativeWorkflowExecutionBinding; taskId: (nodeId: string) => string }
  turns: NativeWorkflowTurnRegistry
  nodeId: string
  adapter: NativeSessionAdapter
  prompt?: string | Promise<string>
  maxAttempts: number
}): Promise<void> {
  return executeNativeWorkflowProviderTurn({
    db: input.db,
    workflowBinding: input.run.binding,
    node: {
      nodeId: input.nodeId,
      taskId: input.run.taskId(input.nodeId),
      targetAgentId: 'agent-1'
    },
    providerBinding: { agent: 'grok', sessionId: `provider-${input.nodeId}` },
    adapter: input.adapter,
    prompt: input.prompt ?? `Run ${input.nodeId}`,
    maxAttempts: input.maxAttempts,
    turns: input.turns,
    taskOutput: { mode: 'reply_ref' },
    timestamp: () => PARALLEL_NOW
  })
}

/** Delays the answer so a test can cancel after send but before terminal. */
function completingProviderHarness(): {
  adapter: NativeSessionAdapter
  sendWithReceipt: ReturnType<typeof vi.fn>
  answer(): void
} {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const turnId = 'provider-turn-answer'
  let complete: (() => void) | undefined
  const sendWithReceipt = vi.fn(
    (binding: NativeSessionBinding) =>
      new Promise<{ turnId: string }>((resolve) => {
        complete = () => {
          const message = {
            id: 'provider-message-answer',
            role: 'assistant',
            blocks: [{ type: 'text', text: 'NATIVE_ANSWER' }],
            timestamp: Date.parse(PARALLEL_NOW),
            source: 'transcript',
            turnId
          } as NativeChatMessage
          for (const listener of listeners) {
            listener({ binding, message })
          }
          resolve({ turnId })
        }
      })
  )
  const adapter = {
    capabilities: {},
    exactSessionTurn: true,
    sendWithReceipt,
    onEvent(listener: (event: NativeSessionEvent) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  } as unknown as NativeSessionAdapter
  return {
    adapter,
    sendWithReceipt,
    answer() {
      if (!complete) {
        throw new Error('provider_turn_not_started')
      }
      complete()
    }
  }
}

/** A guarded adapter whose first failure can be delayed to model cancellation in flight. */
function guardedFailureHarness(delayFirstFailure = false): {
  adapter: NativeSessionAdapter
  sendWithReceipt: ReturnType<typeof vi.fn>
  failBeforeSend(): void
} {
  let rejectFirst: ((reason: Error) => void) | undefined
  const sendWithReceipt = vi.fn((): Promise<{ turnId: string }> => {
    if (delayFirstFailure && sendWithReceipt.mock.calls.length === 1) {
      return new Promise((_resolve, reject) => {
        rejectFirst = reject
      })
    }
    return Promise.reject(new Error('provider_unavailable_before_send'))
  })
  const adapter = {
    capabilities: {},
    exactSessionTurn: true,
    supportsSendGuard: true,
    sendWithReceipt,
    onEvent: () => () => {}
  } as unknown as NativeSessionAdapter
  return {
    adapter,
    sendWithReceipt,
    failBeforeSend() {
      rejectFirst?.(new Error('provider_unavailable_before_send'))
    }
  }
}
