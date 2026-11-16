import { describe, expect, it, vi } from 'vitest'

import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import {
  ResultRefSchema,
  ValueRefSchema
} from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  JsonValue,
  WorkflowDefinitionV2,
  WorkflowEdgeDefinitionV2,
  WorkflowNodeDefinitionV2
} from '../../shared/agent-studio/workflow-v2-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { OrchestrationDb } from '../runtime/orchestration/db'
import {
  providerMessageResultRef,
  taskBusAttemptScopeId
} from '../task-bus/task-bus-native-event-refs'
import { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { taskResultScopeId, workflowOutputRefId } from '../workflow/workflow-data-plane-utils'
import { MAX_NATIVE_TASK_ATTEMPTS } from '../../shared/agent-studio/workflow-native-execution-eligibility'
import { adaptWorkflowV2ToV1 } from './workflow-v2-runtime-adapter'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { WorkflowV2Compiler } from './workflow-v2-compiler'
import {
  materializeNativeWorkflowTaskGraph,
  planNativeWorkflowTaskGraph
} from './native-workflow-task-graph'
import { LegacyNativeWorkflowFixture } from './legacy-native-workflow.fixture'
import { NativeWorkflowExecutionBindingRepository } from './native-workflow-execution-binding-repository'

const NOW = '2026-09-19T12:00:00.000Z'
const WORKSPACE = 'global-floating-terminal'
const FIRST_AGENT = 'agent-1'
const SECOND_AGENT = 'agent-2'
const FIRST_SESSION = 'provider-session-1'
const SECOND_SESSION = 'provider-session-2'
const RUN_ID = 'workflow-native-multi-node'

/**
 * Why the two fan-in inputs target different agents: `createDispatchContext` admits one active
 * dispatch per provider terminal handle, and that handle is `provider:<agent>:<session>`. Two
 * nodes on the *same* Managed Agent therefore contend for one handle — the driver queues the
 * second, which has its own case below. Distinct agents are what make a pass with two genuinely
 * concurrent turns a legal shape at all.
 *
 * Why the tasks declare a structured output: a fan-in reads *values*, and a `reply_ref`
 * task produces none — it only points at the provider message. Without a value the fan-in
 * blocks on `workflow_node_output_empty` and the consumer never becomes ready.
 */
const STRUCTURED_SCHEMA = {
  type: 'object',
  properties: { label: { type: 'string' } },
  required: ['label']
}

/** A multi-node production-entry flow through published definition, native start, and approval. */
describe('NativeWorkflowExecutionAuthority multi-node execution', () => {
  it('resolves a fan-in output after approval into the downstream provider prompt', async () => {
    const published = definition(RUN_ID)
    const boundNodes = published.nodes.map((node) => {
      if (node.id !== 'after' || node.type !== 'agent_task') {
        return node
      }
      return {
        ...node,
        config: {
          ...node.config,
          promptTemplate: 'Review upstream result: {{approved}}',
          bindings: {
            approved: {
              kind: 'node_output' as const,
              nodeId: 'merge',
              port: 'result' as const,
              path: '$.left.label'
            }
          }
        }
      }
    })
    const boundDefinition: WorkflowDefinitionV2 = {
      ...published,
      nodes: [
        ...boundNodes,
        {
          id: 'review',
          type: 'approval',
          typeVersion: 1,
          title: 'Review upstream result',
          config: { prompt: 'Approve the merged output?' }
        }
      ],
      edges: [
        ...published.edges.filter((entry) => entry.id !== 'merge:result->after:input'),
        edge('merge', 'result', 'review', 'input'),
        edge('review', 'approved', 'after', 'input')
      ]
    }
    const harness = createHarness(boundDefinition, {}, true)

    try {
      const initialRun = await harness.startRun()

      expect(initialRun.status).toBe('waiting_approval')
      expect(
        harness.dbHandle.listRuns({ limit: 10 }).runs.filter((candidate) => candidate.legacy === 1)
      ).toEqual([expect.objectContaining({ id: 'run_legacy_local' })])
      expect(
        harness.dbHandle.listRuns({ limit: 10 }).runs.filter((candidate) => candidate.legacy === 0)
      ).toHaveLength(1)
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(2)

      const run = await harness.authority.resolveApproval({
        workflowRunId: RUN_ID,
        nodeId: 'review',
        actorId: 'operator',
        decision: 'approve'
      })

      expect(run.status).toBe('completed')
      expect(harness.sendWithReceipt).toHaveBeenCalledWith(
        expect.objectContaining({ sessionId: FIRST_SESSION }),
        'Review upstream result: ok',
        expect.any(Object)
      )
    } finally {
      harness.close()
    }
  })

  it('runs every task node on a provider session and aggregates the fan-in between them', async () => {
    const harness = createHarness()

    try {
      const drive = await harness.authority.driveRun(RUN_ID)

      expect(drive.dispatched).toEqual(['left', 'right', 'after'])
      expect(drive.passes).toBe(2)
      // Why nothing was deferred: `left` and `right` resolve to different handles, so one pass
      // admits both. This is the other half of the queueing contract — the guard is per handle,
      // not a global serialisation.
      expect(drive.queued).toEqual([])
      expect(harness.maxConcurrentSends()).toBe(2)
      // One turn per task node: the fan-in node's work is aggregation, so it never reaches
      // a provider and never spends a session.
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(3)

      for (const [nodeId, sessionId] of [
        ['left', FIRST_SESSION],
        ['right', SECOND_SESSION],
        ['after', FIRST_SESSION]
      ] as const) {
        expect(harness.task(nodeId).status).toBe('completed')
        // Why this is the assertion that proves the wiring: the binding row is written by
        // `insert` with every node unbound, so a session can only appear here because
        // `startNodeTurn` persisted it for the node that was actually dispatched — and the
        // session it persisted is that node's own, not the first one the run happened to use.
        expect(harness.bindingNode(nodeId).execution).toEqual({
          target_agent_id: nodeId === 'right' ? SECOND_AGENT : FIRST_AGENT,
          provider: 'grok',
          provider_session_id: sessionId
        })
        expect(harness.dispatchCount(nodeId)).toBe(1)
      }

      // The aggregation node keeps its row and gains no session.
      expect(harness.task('merge').status).toBe('completed')
      expect(harness.bindingNode('merge').execution).toBeNull()
      expect(harness.dispatchCount('merge')).toBe(0)
      expect(harness.workerDispatchCount()).toBe(0)

      // The aggregate is built from the two provider replies, so this is the proof that
      // the fan-in read the turns' values rather than just closing its gate.
      const mergeResult = JSON.parse(harness.task('merge').result!) as {
        valueRefs: { value: unknown }[]
      }
      expect(mergeResult.valueRefs.map((reference) => reference.value)).toEqual([
        { left: { label: 'ok' }, right: { label: 'ok' } }
      ])

      expect(harness.authority.get(RUN_ID)?.status).toBe('completed')
      expect(harness.persistProviderResult).toHaveBeenCalledTimes(3)
    } finally {
      harness.close()
    }
  })

  it('queues a sibling node whose provider handle is already taken', async () => {
    // Both branches target one Managed Agent, so both resolve to `provider:agent-1:<session>`.
    // Only one dispatch per handle is admitted, so the second has to wait rather than fail.
    const harness = createHarness(definition(RUN_ID, FIRST_AGENT))

    try {
      const drive = await harness.authority.driveRun(RUN_ID)

      expect(drive.dispatched).toEqual(['left', 'right', 'after'])
      // Why `right` is the deferred one: a pass walks ready Tasks in creation order, which is
      // graph order, so the first claimant of a handle is always the earlier node.
      expect(drive.queued).toEqual(['right'])
      // One more pass than the distinct-agent shape: the two siblings can no longer share one.
      expect(drive.passes).toBe(3)
      // The deferred node is *sequenced*, not merely slowed: nothing ever overlapped on the
      // handle. Together with the `2` asserted in the distinct-agent case, this is what shows
      // the guard is per handle rather than a global serialisation.
      expect(harness.maxConcurrentSends()).toBe(1)
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(3)

      for (const nodeId of ['left', 'right', 'after'] as const) {
        expect(harness.task(nodeId).status).toBe('completed')
        expect(harness.bindingNode(nodeId).execution).toEqual({
          target_agent_id: FIRST_AGENT,
          provider: 'grok',
          provider_session_id: FIRST_SESSION
        })
        // Why this separates queueing from refusing: a refused dispatch fails its node, so a
        // node that had been turned away could not also carry exactly one dispatch context.
        expect(harness.dispatchCount(nodeId)).toBe(1)
      }

      expect(harness.task('merge').status).toBe('completed')
      expect(harness.authority.get(RUN_ID)?.status).toBe('completed')
      expect(harness.persistProviderResult).toHaveBeenCalledTimes(3)
    } finally {
      harness.close()
    }
  })

  it('retries one node inside its own turn without spending another drive pass', async () => {
    // `left` is admitted two attempts and its first send fails before the provider is handed
    // anything, which is the only failure shape the retry guard lets a retry follow. The two
    // branches still resolve to different handles, so the pass structure stays the one the
    // first case pins: a retry is invisible to the driver.
    const harness = createHarness(definition(RUN_ID, SECOND_AGENT, 2), {
      failBeforeSendForSession: FIRST_SESSION
    })

    try {
      const drive = await harness.authority.driveRun(RUN_ID)

      expect(drive.dispatched).toEqual(['left', 'right', 'after'])
      // Why this is the point of the case: the retry never re-entered the driver. A pass is
      // still one wave of nodes, and `left` is dispatched once as far as the driver is
      // concerned even though its turn spent two attempts.
      expect(drive.passes).toBe(2)
      expect(drive.queued).toEqual([])

      // Why the spent attempt is asserted and not just the successful one: the retry is only
      // bounded if the attempt that failed stays durable evidence. A turn that retried without
      // leaving the first dispatch behind could retry forever unnoticed.
      expect(harness.dispatchRows('left')).toEqual([
        { status: 'failed', last_failure: 'provider_unavailable_before_send' },
        { status: 'completed', last_failure: null }
      ])
      // The other two task nodes were never retried.
      for (const nodeId of ['right', 'after'] as const) {
        expect(harness.dispatchRows(nodeId)).toEqual([{ status: 'completed', last_failure: null }])
      }
      expect(harness.task('left').status).toBe('completed')
      const retriedNode = harness.authority
        .get(RUN_ID)
        ?.nodes.find((node) => node.nodeId === 'left')
      if (!retriedNode) {
        throw new Error('native_retry_node_missing')
      }
      const retriedTask = harness.task('left')
      const latestDispatch = harness.dbHandle.getDispatchContext(retriedTask.id)
      if (!latestDispatch) {
        throw new Error('native_retry_dispatch_missing')
      }
      const dispatchIds = harness.dispatchIds('left')
      expect(dispatchIds).toHaveLength(2)
      expect(dispatchIds[0]?.id).not.toBe(latestDispatch.id)
      expect(dispatchIds[1]?.id).toBe(latestDispatch.id)
      expect(retriedNode.attempts).toBe(2)
      expect(retriedNode.dispatchId).toBe(latestDispatch.id)

      // Why this pins attempt identity: downstream values must derive from the ResultRef
      // committed by the successful attempt, never from a prior run of the same task.
      const terminalResult = ResultRefSchema.parse(retriedNode.resultRefs?.[0])
      const currentOutput = ValueRefSchema.parse(retriedNode.valueRefs?.[0])
      expect(taskResultScopeId(retriedNode)).toBe(
        taskBusAttemptScopeId(retriedTask.id, retriedTask.run_id, latestDispatch.id)
      )
      expect(terminalResult.scope).toEqual({
        kind: 'task',
        id: taskResultScopeId(retriedNode)
      })
      const successfulPersistedResult = harness.persistProviderResult.mock.calls
        .map(([persisted]) => persisted)
        .find((persisted) => persisted.reference.refId === terminalResult.refId)
      if (
        !successfulPersistedResult ||
        terminalResult.kind !== 'provider_message' ||
        !terminalResult.ownerAgentId
      ) {
        throw new Error('native_retry_result_identity_missing')
      }
      const attemptIdentity = {
        taskId: retriedTask.id,
        runId: retriedTask.run_id,
        targetAgentId: terminalResult.ownerAgentId
      }
      const providerBinding = {
        agent: terminalResult.provider,
        sessionId: terminalResult.sessionId
      }
      expect(terminalResult).toEqual(
        providerMessageResultRef(
          { ...attemptIdentity, dispatchId: latestDispatch.id },
          providerBinding,
          successfulPersistedResult.message
        )
      )
      expect(terminalResult.refId).not.toBe(
        providerMessageResultRef(
          attemptIdentity,
          providerBinding,
          successfulPersistedResult.message
        ).refId
      )
      expect(currentOutput.refId).toBe(
        workflowOutputRefId(RUN_ID, retriedNode.nodeId, currentOutput.value, terminalResult.refId)
      )

      // Four sends for three nodes, and only the successful attempts produced a result: the
      // retried attempt really went back to the provider, and the failed one persisted nothing.
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(4)
      expect(harness.persistProviderResult).toHaveBeenCalledTimes(3)

      // The fan-in still reads the retried node's value, so the retry is transparent downstream.
      const mergeResult = JSON.parse(harness.task('merge').result!) as {
        valueRefs: { value: unknown }[]
      }
      expect(mergeResult.valueRefs.map((reference) => reference.value)).toEqual([
        { left: { label: 'ok' }, right: { label: 'ok' } }
      ])
      expect(harness.authority.get(RUN_ID)?.status).toBe('completed')
    } finally {
      harness.close()
    }
  })

  it('resumes a run that died between turns when restart reconciliation runs', async () => {
    // ⑥″: the drive is in-memory, so a run that lost its process between turns (a node is
    // `ready`, nothing bound, nothing failed) would sit forever — reconciliation is the only
    // startup pass that can see it. Resuming it must dispatch only the node that never ran.
    const harness = createHarness()
    try {
      // The crash shape, rebuilt by hand: `left` completed before the crash, `right` never
      // dispatched, and the in-memory drive is gone with the process. The result row carries
      // the same shape a real turn writes, because the fan-in aggregation reads it back.
      const leftTask = harness.task('left')
      const resultScopeId = taskResultScopeId({ taskId: leftTask.id, runId: leftTask.run_id })
      if (!resultScopeId) {
        throw new Error('test_task_result_scope_unavailable')
      }
      const preCrashResultRef = ResultRefSchema.parse({
        schemaVersion: 1,
        refId: 'provider-result-pre-crash-left',
        kind: 'provider_message',
        scope: { kind: 'task', id: resultScopeId },
        provider: 'grok',
        sessionId: FIRST_SESSION,
        messageId: 'message-pre-crash-left',
        ownerAgentId: FIRST_AGENT
      })
      const preCrashValue = { label: 'ok' }
      const preCrashValueRef = ValueRefSchema.parse({
        schemaVersion: 1,
        refId: workflowOutputRefId(RUN_ID, 'left', preCrashValue, preCrashResultRef.refId),
        scope: { kind: 'workflow', id: RUN_ID },
        schemaId: 'workflow.output.left',
        kind: 'inline_json',
        value: preCrashValue
      })
      harness.dbHandle.updateTaskStatus(
        leftTask.id,
        'completed',
        JSON.stringify({
          turnId: 'provider-turn-pre-crash',
          resultRefs: [preCrashResultRef],
          artifactRefs: [],
          valueRefs: [preCrashValueRef]
        })
      )

      expect(harness.authority.reconcileInterruptedRuns()).toEqual({
        failedWorkflowRunIds: [],
        unchangedWorkflowRunIds: [RUN_ID],
        uncertainWorkflowRunIds: [],
        resumableWorkflowRunIds: [RUN_ID]
      })

      // The resumed drive finished the run, starting exactly one new turn: `right`.
      await vi.waitFor(() => {
        expect(harness.authority.get(RUN_ID)?.status).toBe('completed')
      })
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(2)
      expect(harness.dispatchCount('left')).toBe(0)
      expect(harness.dispatchCount('right')).toBe(1)
      expect(harness.dispatchCount('after')).toBe(1)
    } finally {
      harness.close()
    }
  })

  it('refuses an over-ceiling retry budget at the definition layer, before any engine sees it', async () => {
    // This case used to drive a five-attempt graph through `driveRun` and expect a named refusal,
    // on the grounds that `driveRun` is reachable without `start()`. That is still true, but the
    // scenario is no longer reachable that way: the V2 schema caps `maxAttempts` at the same
    // ceiling the admission policy enforces — the same constant, imported by both — so a
    // definition carrying eleven cannot be compiled, and `driveRun` reads a definition that was
    // compiled.
    //
    // What still guards the path is the definition layer itself, which is what this now asserts.
    // The policy guard on a *persisted* definition — the one that reads JSON rather than a parsed
    // request — is covered directly in `native-workflow-execution-retry.test.ts`.
    const harness = createHarness()

    try {
      expect(() =>
        new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(
          definition(RUN_ID, SECOND_AGENT, MAX_NATIVE_TASK_ATTEMPTS + 1)
        )
      ).toThrow()

      // A budget at the ceiling still compiles and still drives, so the refusal above is about the
      // value rather than about the graph shape.
      const atCeiling = createHarness(definition(RUN_ID, SECOND_AGENT, MAX_NATIVE_TASK_ATTEMPTS))
      try {
        await expect(atCeiling.authority.driveRun(RUN_ID)).resolves.toBeDefined()
      } finally {
        atCeiling.close()
      }
      expect(harness.sendWithReceipt).not.toHaveBeenCalled()
    } finally {
      harness.close()
    }
  })

  it('fails a node whose send outcome is unknown without retrying it or stranding its sibling', async () => {
    // The other half of the retry contract: `left` is admitted two attempts, but its failure
    // happens *after* the provider was handed the prompt, so the outcome is indeterminate — the
    // turn may or may not have run. Retrying would risk a second execution, so the node must
    // fail closed instead. `right` is on another handle and must still finish.
    const harness = createHarness(definition(RUN_ID, SECOND_AGENT, 2), {
      failAfterSendForSession: FIRST_SESSION
    })

    try {
      const drive = await harness.authority.driveRun(RUN_ID)

      // `after` is absent because the fan-in waits on a node that can never complete.
      expect(drive.dispatched).toEqual(['left', 'right'])
      expect(harness.dispatchRows('left')).toEqual([
        { status: 'failed', last_failure: 'provider_indeterminate' }
      ])
      expect(harness.task('left')).toMatchObject({
        status: 'failed',
        result: 'provider_indeterminate'
      })
      // Why this is the multi-node claim: the sibling shares neither handle nor fate, so one
      // node's indeterminate failure must not take the other's work down with it.
      expect(harness.task('right').status).toBe('completed')
      expect(harness.dispatchRows('right')).toEqual([{ status: 'completed', last_failure: null }])
      // Two sends for two nodes: the indeterminate attempt was never repeated.
      expect(harness.sendWithReceipt).toHaveBeenCalledTimes(2)
      // The fan-in keeps waiting rather than failing or inventing an aggregate.
      expect(harness.task('merge').status).toBe('pending')
      expect(harness.authority.get(RUN_ID)?.status).toBe('failed')
    } finally {
      harness.close()
    }
  })
})

/**
 * `published` is a parameter so a case can choose the graph shape; everything else — the run,
 * the materialized Tasks, the binding row — is derived from it, so the harness cannot drift
 * between shapes. `provider` carries the one knob the provider double has: which session fails
 * once before anything is sent.
 */
function createHarness(
  published: WorkflowDefinitionV2 = definition(RUN_ID),
  providerOptions: {
    failBeforeSendForSession?: string
    failAfterSendForSession?: string
  } = {},
  startThroughAuthority = false
) {
  const db = new OrchestrationDb(':memory:')
  const repository = new CollaborationKernelRepository(':memory:')
  const dataPlane = new WorkflowDataPlane({
    repository,
    agents: { getManagedAgentInstances: () => [] },
    now: () => NOW
  })
  const provider = providerHarness(providerOptions)
  const persistProviderResult = vi.fn()
  const taskIds = new Map<string, string>()

  const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(published)
  const nativeInput = {
    request: {
      workflowId: published.workflowId,
      version: published.version,
      workflowRunId: RUN_ID,
      correlationId: `${RUN_ID}:correlation`,
      executionAuthority: 'native_orchestration' as const
    },
    published: { definition: published, planHash: plan.planHash, publishedAt: NOW },
    plan
  }

  if (!startThroughAuthority) {
    const adapted = adaptWorkflowV2ToV1(published, plan)
    const graph = planNativeWorkflowTaskGraph(adapted, plan)
    const run = db.createRun({
      objective: RUN_ID,
      coordinatorHandle: `studio-workflow:${RUN_ID}`,
      coordinatorPaneKey: `studio-workflow:${RUN_ID}`
    })
    const materialization = materializeNativeWorkflowTaskGraph(db, run.id, graph)
    for (const [nodeId, taskId] of materialization.taskIdByNodeId) {
      taskIds.set(nodeId, taskId)
    }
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
  }

  const authority = new LegacyNativeWorkflowFixture({
    orchestrationDb: db,
    agents: agentRegistry(),
    nativeSessionAdapters: new Map([['grok', provider.adapter]]),
    workflowDataPlane: dataPlane,
    persistProviderResult,
    now: () => new Date(NOW)
  })

  function taskIdOf(nodeId: string): string {
    const id =
      new NativeWorkflowExecutionBindingRepository(db)
        .get(RUN_ID)
        ?.nodes.find((entry) => entry.node_id === nodeId)?.native_task_id ?? taskIds.get(nodeId)
    if (!id) {
      throw new Error(`unmapped node ${nodeId}`)
    }
    return id
  }

  return {
    authority,
    startRun: () => authority.run(nativeInput),
    dbHandle: db,
    sendWithReceipt: provider.sendWithReceipt,
    maxConcurrentSends: provider.maxConcurrentSends,
    persistProviderResult,
    task(nodeId: string) {
      const task = db.getTask(taskIdOf(nodeId))
      if (!task) {
        throw new Error(`missing task ${nodeId}`)
      }
      return task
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
    dispatchRows: (nodeId: string) =>
      db.db
        .prepare(
          'SELECT status, last_failure FROM dispatch_contexts WHERE task_id = ? ORDER BY rowid'
        )
        .all(taskIdOf(nodeId)) as { status: string; last_failure: string | null }[],
    dispatchIds: (nodeId: string) => {
      const rows = db.db
        .prepare('SELECT id FROM dispatch_contexts WHERE task_id = ? ORDER BY rowid')
        .all(taskIdOf(nodeId))
      const dispatches: { id: string }[] = []
      for (const row of rows) {
        if (
          typeof row !== 'object' ||
          row === null ||
          !('id' in row) ||
          typeof row.id !== 'string'
        ) {
          throw new Error('native_dispatch_id_row_invalid')
        }
        dispatches.push({ id: row.id })
      }
      return dispatches
    },
    workerDispatchCount: () =>
      (db.db.prepare('SELECT COUNT(*) AS count FROM worker_dispatches').get() as { count: number })
        .count,
    close: () => {
      repository.close()
      db.close()
    }
  }
}

/**
 * Why each send gets its own turn id: one provider session can host more than one turn over a
 * run (a node's own turn, and a later node's turn on the same agent), so the frame filter
 * cannot tell two turns apart by binding alone — only the receipt's turn id can.
 *
 * Why concurrency is measured here and not at the dispatch context: this is the narrowest
 * observable point that a queued node would have crossed, so the peak is a direct measure of
 * whether two nodes were ever in flight on one handle.
 *
 * Why `failBeforeSendForSession` throws *before* `beforeSend`: that callback is what marks a
 * send as started, and the retry guard only admits a retry while nothing has been handed to
 * the provider — so a pre-send throw is the only failure shape a retry is allowed to follow.
 * `failAfterSendForSession` throws *after* it, which is the indeterminate shape the guard must
 * refuse to retry.
 */
function providerHarness(
  options: { failBeforeSendForSession?: string; failAfterSendForSession?: string } = {}
): {
  adapter: NativeSessionAdapter
  sendWithReceipt: ReturnType<typeof vi.fn>
  maxConcurrentSends: () => number
} {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  let sends = 0
  let active = 0
  let peakActive = 0
  let failedBeforeSend = false
  let failedAfterSend = false
  const sendWithReceipt = vi.fn(
    async (
      binding: NativeSessionBinding,
      _text: string,
      sendOptions?: NativeSessionSendOptions
    ) => {
      sends += 1
      active += 1
      peakActive = Math.max(peakActive, active)
      try {
        if (options.failBeforeSendForSession === binding.sessionId && !failedBeforeSend) {
          failedBeforeSend = true
          throw new Error('provider_unavailable_before_send')
        }
        sendOptions?.beforeSend()
        if (options.failAfterSendForSession === binding.sessionId && !failedAfterSend) {
          failedAfterSend = true
          throw new Error('provider_indeterminate')
        }
        const turnId = `provider-turn-${sends}`
        const message = {
          id: `provider-message-${sends}`,
          role: 'assistant',
          blocks: [{ type: 'text', text: JSON.stringify({ label: 'ok' }) }],
          timestamp: Date.parse(NOW),
          source: 'transcript',
          turnId
        } as NativeChatMessage
        // Why this suspends: the measured quantity is overlap, and a body with no suspension
        // point is atomic in a single-threaded runtime — two callers in flight would still never
        // both be inside it, so the peak would read 1 no matter what the driver did. A real
        // provider send awaits I/O for seconds; one microtask is the smallest honest stand-in.
        await Promise.resolve()
        for (const listener of listeners) {
          listener({ binding, message })
        }
        return { turnId }
      } finally {
        active -= 1
      }
    }
  )
  const adapter = {
    capabilities: {},
    exactSessionTurn: true,
    // Why declared unconditionally: the authority refuses any node admitted more than one
    // attempt when its adapter cannot mark the moment a send starts, so without this the retry
    // case would be refused at `workflow_native_retry_guard_unavailable` rather than exercised.
    supportsSendGuard: true,
    sendWithReceipt,
    onEvent(listener: (event: NativeSessionEvent) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  } as unknown as NativeSessionAdapter
  return { adapter, sendWithReceipt, maxConcurrentSends: () => peakActive }
}

function agentRegistry(): { getManagedAgentInstances(): ManagedAgentInstance[] } {
  return {
    getManagedAgentInstances: () => [
      managedAgent(FIRST_AGENT, FIRST_SESSION),
      managedAgent(SECOND_AGENT, SECOND_SESSION)
    ]
  }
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

/**
 * `start → {left, right} → merge → after`: two provider turns gated by one fan-in.
 *
 * `rightAgentId` defaults to the second agent so the default shape exercises two distinct
 * provider handles; passing the first agent's id makes both branches contend for one handle.
 * `leftMaxAttempts` is a parameter because a retry is only observable when the retried node's
 * own turn is allowed more than one attempt.
 */
function definition(
  workflowId: string,
  rightAgentId: string = SECOND_AGENT,
  leftMaxAttempts = 1
): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId,
    version: 1,
    lifecycle: 'published',
    title: 'Native multi-node workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      start(),
      agentTask('left', FIRST_AGENT, leftMaxAttempts),
      agentTask('right', rightAgentId),
      merge(),
      agentTask('after', FIRST_AGENT),
      end()
    ],
    edges: [
      edge('start', 'output', 'left', 'input'),
      edge('start', 'output', 'right', 'input'),
      edge('left', 'result', 'merge', 'input'),
      edge('right', 'result', 'merge', 'input'),
      edge('merge', 'result', 'after', 'input'),
      edge('after', 'result', 'end', 'input')
    ],
    createdAt: NOW,
    updatedAt: NOW
  }
}

function merge(): WorkflowNodeDefinitionV2 {
  return {
    id: 'merge',
    type: 'fan_in',
    typeVersion: 1,
    title: 'merge',
    config: {
      inputs: {
        left: { kind: 'node_output', nodeId: 'left', port: 'result' },
        right: { kind: 'node_output', nodeId: 'right', port: 'result' }
      },
      mode: 'object',
      require: 'all'
    }
  }
}

function start(): WorkflowNodeDefinitionV2 {
  return { id: 'start', type: 'start', typeVersion: 1, title: 'start', config: {} }
}

function end(): WorkflowNodeDefinitionV2 {
  return { id: 'end', type: 'end', typeVersion: 1, title: 'end', config: {} }
}

function agentTask(id: string, agentId: string, maxAttempts = 1): WorkflowNodeDefinitionV2 {
  return {
    id,
    type: 'agent_task',
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'fixed_agent', agentId },
      promptTemplate: `Run ${id}`,
      bindings: {} as Record<string, JsonValue>,
      output: { mode: 'structured', schema: STRUCTURED_SCHEMA },
      retryPolicy: { maxAttempts, backoff: 'none' },
      legacyWorkspaceId: WORKSPACE
    }
  }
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
