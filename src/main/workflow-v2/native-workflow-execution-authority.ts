import { resolveNativeWorkflowNodePrompt } from './native-workflow-node-prompt'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import {
  NativeWorkflowExecutionBindingRepository,
  type NativeWorkflowExecutionBinding
} from './native-workflow-execution-binding-repository'
import { resolveNativeWorkflowNodeProvider } from './native-workflow-provider-resolution'
import type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
import {
  failNativeWorkflowDrive,
  notifyNativeWorkflowSettlement,
  resumeNativeWorkflowRuns,
  trackNativeWorkflowDrive
} from './native-workflow-active-drives'
import { prepareNativeWorkflowTargets } from './native-workflow-session-preparation'
import { launchNativeWorkflow } from './native-workflow-launch'
import { assertReplayIdentity } from './native-workflow-launch-policy'
import { readNativeWorkflowApprovalSource } from './native-workflow-approval-source'
import { NativeWorkflowSessionStore } from './native-workflow-session-store'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import { readNativeWorkflowNodeSession } from './native-workflow-session-source'
import type { NativeOrchestrationWorkflowRunInput } from './native-workflow-published-run-input'
import type { NativeWorkflowNodeExecution } from './native-workflow-execution-binding-repository'
import { NativeWorkflowTurnRegistry } from './native-workflow-active-turns'
import {
  expireNativeApprovalNode,
  findPendingGate,
  nativeApprovalDeadlinePassed,
  resolveNativeApprovalNode,
  type NativeApprovalDecision
} from './native-workflow-approval'
import { cancelNativeWorkflowRun } from './native-workflow-cancellation'
import {
  assertNativeDefinitionTaskConstraints,
  assertNativeWorkflowDataPlaneAvailable
} from './native-workflow-execution-policy'
import { executeNativeWorkflowProviderTurn } from './native-workflow-provider-turn'
import {
  reconcileInterruptedNativeWorkflowRuns,
  type NativeWorkflowRestartReconciliation
} from './native-workflow-restart-reconciliation'
import {
  driveNativeWorkflowRun,
  type NativeWorkflowNodeTurnTarget,
  type NativeWorkflowRunDrive
} from './native-workflow-run-driver'
import { projectNativeWorkflowRun } from './native-workflow-run-projection'
/** Native workflow runs retain one execution, recovery and control owner. */
export class NativeWorkflowExecutionAuthority {
  private readonly now: () => Date
  private readonly bindings: NativeWorkflowExecutionBindingRepository
  private readonly sessions: NativeWorkflowSessionStore
  /**
   * Node-scoped: a run may keep several nodes in flight, and cancelling one must not
   * abort a sibling. Run-scoped keys let the second node's turn overwrite the first.
   */
  private readonly turns = new NativeWorkflowTurnRegistry()
  /** Recovery tracks one drive per historical run; turns remain node-scoped. */
  private readonly activeExecutions = new Map<string, Promise<void>>()

  constructor(private readonly deps: NativeWorkflowExecutionAuthorityDeps) {
    this.now = deps.now ?? (() => new Date())
    this.bindings = new NativeWorkflowExecutionBindingRepository(deps.orchestrationDb)
    this.sessions = new NativeWorkflowSessionStore(deps.orchestrationDb)
  }

  async run(input: NativeOrchestrationWorkflowRunInput): Promise<WorkflowRunRecord> {
    const started = await this.startPrepared(input)
    await this.activeExecutions.get(input.request.workflowRunId)
    return this.get(input.request.workflowRunId) ?? started
  }

  prepareTargets(input: NativeOrchestrationWorkflowRunInput, assertCurrent?: () => void) {
    return prepareNativeWorkflowTargets(input, this.deps, assertCurrent, this.sessions)
  }

  readApprovalSource(workflowRunId: string, nodeId: string) {
    return readNativeWorkflowApprovalSource(
      this.deps.orchestrationDb,
      this.bindings.get(workflowRunId),
      nodeId
    )
  }

  async startPrepared(
    input: NativeOrchestrationWorkflowRunInput,
    assertCurrent?: () => void,
    admittedTargets?: ReadonlyMap<string, NativeWorkflowNodeExecution>
  ): Promise<WorkflowRunRecord> {
    assertCurrent?.()
    const targets =
      admittedTargets ??
      (!this.bindings.get(input.request.workflowRunId)
        ? await this.prepareTargets(input, assertCurrent)
        : undefined)
    assertCurrent?.()
    return this.start(input, targets)
  }

  start(
    input: NativeOrchestrationWorkflowRunInput,
    admittedTargets?: ReadonlyMap<string, NativeWorkflowNodeExecution>
  ): WorkflowRunRecord {
    const existing = this.bindings.get(input.request.workflowRunId)
    if (existing) {
      assertReplayIdentity(existing, input)
      return this.project(existing)
    }
    const { binding, created } = launchNativeWorkflow(
      input,
      this.deps,
      this.bindings,
      admittedTargets,
      this.sessions
    )
    if (created) {
      trackNativeWorkflowDrive(this.activeExecutions, binding.workflow_run_id, this.drive(binding))
    }
    return this.project(binding)
  }

  get(workflowRunId: string): WorkflowRunRecord | null {
    const binding = this.bindings.get(workflowRunId)
    return binding ? this.project(binding) : null
  }

  getExecutionIdentity(workflowRunId: string) {
    return this.bindings.getIdentity(workflowRunId)
  }
  getNodeExecutionIdentity(workflowRunId: string, nodeId: string) {
    return this.bindings.getNodeIdentity(workflowRunId, nodeId)
  }
  readNodeSession(workflowRunId: string, nodeId: string) {
    if (!this.getNodeDispatchStartedAt(workflowRunId, nodeId)) {
      return null
    }
    return readNativeWorkflowNodeSession(this.sessions, this.bindings.get(workflowRunId), nodeId)
  }
  canVerifyExecutionWorkspace(): boolean {
    return Boolean(this.deps.verifyExecutionWorkspace)
  }
  getNodeDispatchStartedAt(workflowRunId: string, nodeId: string): string | null {
    const node = this.bindings.get(workflowRunId)?.nodes.find((entry) => entry.node_id === nodeId)
    const dispatch = node ? this.deps.orchestrationDb.getDispatchContext(node.native_task_id) : null
    return exposeUtcTimestamp(dispatch?.dispatched_at ?? dispatch?.created_at ?? null)
  }

  preparationIssue(workflowRunId: string, planHash: string): string | null {
    return this.sessions.preparationIssue(workflowRunId, planHash)
  }

  list(): WorkflowRunRecord[] {
    return this.bindings.list().map((binding) => this.project(binding))
  }

  async cancel(input: unknown): Promise<WorkflowRunRecord> {
    const run = await cancelNativeWorkflowRun(input, {
      db: this.deps.orchestrationDb,
      bindings: this.bindings,
      turns: this.turns
    })
    notifyNativeWorkflowSettlement(run.workflowRunId, this.deps.onRunSettled)
    return run
  }

  reconcileInterruptedRuns(): NativeWorkflowRestartReconciliation {
    const result = reconcileInterruptedNativeWorkflowRuns(this.deps.orchestrationDb, this.bindings)
    // Why resumable runs are re-driven here and nowhere else: restart reconciliation is the
    // single startup pass over interrupted runs, and a resumable run lost no in-flight turn,
    // so resuming replays no provider side effect. Without this the run would sit with
    // `ready` Tasks that nothing advances (the multi-node await-boundary crash shape).
    resumeNativeWorkflowRuns({
      bindings: this.bindings,
      resumableWorkflowRunIds: result.resumableWorkflowRunIds,
      activeExecutions: this.activeExecutions,
      drive: (binding) => this.drive(binding)
    })
    return result
  }

  /**
   * Advance one native run node by node until it is quiescent.
   *
   * Public for explicit continuation; `start()` and restart reconciliation use the same driver.
   */
  async driveRun(workflowRunId: string): Promise<NativeWorkflowRunDrive> {
    const result = await driveNativeWorkflowRun(
      {
        db: this.deps.orchestrationDb,
        bindings: this.bindings,
        ...(this.deps.workflowDataPlane ? { workflowDataPlane: this.deps.workflowDataPlane } : {}),
        startNodeTurn: (target) => this.startNodeTurn(target),
        // Historical continuation retains the original retry and output limits.
        assertAdmission: (definition) => {
          assertNativeDefinitionTaskConstraints(definition)
          assertNativeWorkflowDataPlaneAvailable(definition, Boolean(this.deps.workflowDataPlane))
        }
      },
      workflowRunId
    )
    notifyNativeWorkflowSettlement(workflowRunId, this.deps.onRunSettled)
    return result
  }

  async resolveApproval(input: {
    workflowRunId: string
    nodeId: string
    actorId: string
    decision: NativeApprovalDecision
  }): Promise<WorkflowRunRecord> {
    const binding = this.bindings.get(input.workflowRunId)
    if (!binding) {
      throw new Error('workflow_native_run_not_found')
    }
    const node = binding.nodes.find((entry) => entry.node_id === input.nodeId)
    if (!node) {
      throw new Error('workflow_native_run_node_not_bound')
    }
    // Why the deadline is enforced where the decision arrives and not where the gate opens: a gate
    // is opened by a drive that may run long before anyone answers, so only the answer's own time
    // can tell a decision the author's delay still covered from one it no longer did.
    const pending = findPendingGate(this.deps.orchestrationDb, node.native_task_id)
    const declared = this.project(binding).definition.nodes.find(
      (entry) => entry.id === input.nodeId
    )?.approvalExpiresInMs
    if (
      pending &&
      nativeApprovalDeadlinePassed({
        gate: pending,
        expiresInMs: declared,
        at: this.timestamp()
      })
    ) {
      expireNativeApprovalNode({ db: this.deps.orchestrationDb, taskId: node.native_task_id })
      await this.drive(binding)
      throw new Error('workflow_approval_expired')
    }
    resolveNativeApprovalNode({
      db: this.deps.orchestrationDb,
      taskId: node.native_task_id,
      actorId: input.actorId,
      decision: input.decision
    })
    await this.drive(binding)
    return this.project(binding)
  }

  private async startNodeTurn(target: NativeWorkflowNodeTurnTarget): Promise<void> {
    const prepared = this.sessions.get(target.binding.workflow_run_id, target.node.node_id)
    if (prepared && prepared.planHash !== target.binding.execution_plan_hash) {
      throw new Error('workflow_native_session_scope_changed')
    }
    if (prepared?.catalogWorkspace) {
      if (!this.deps.verifyExecutionWorkspace) {
        throw new Error('workflow_native_execution_workspace_unverifiable')
      }
      await this.deps.verifyExecutionWorkspace({
        workspaceId: prepared.workspaceId,
        cwd: prepared.approvedRoot,
        executionHostId: prepared.executionHostId
      })
    }
    const { providerBinding, adapter, executionAuthority } = resolveNativeWorkflowNodeProvider(
      this.deps,
      target.task,
      target.node.execution,
      prepared?.creation.state === 'ready' ? prepared.binding : undefined
    )
    const prompt = resolveNativeWorkflowNodePrompt(this.deps, target)
    // The authority is frozen HERE, before the turn is dispatched and before any artifact exists:
    // the host + root are recorded with the node's provider facts so a later workspace change can
    // never redefine where this run's artifacts may be read from. A run with no grounded cwd freezes
    // an empty root, which reads fail closed on rather than substituting current registry state.
    this.bindings.bindNodeExecution({
      workflowRunId: target.binding.workflow_run_id,
      nodeId: target.node.node_id,
      execution: {
        target_agent_id: target.task.targetAgentId,
        provider: providerBinding.agent,
        provider_session_id: providerBinding.sessionId,
        ...(executionAuthority.approvedRoot
          ? {
              execution_host_id: executionAuthority.executionHostId,
              approved_root: executionAuthority.approvedRoot
            }
          : {})
      }
    })
    await executeNativeWorkflowProviderTurn({
      db: this.deps.orchestrationDb,
      workflowBinding: target.binding,
      node: {
        nodeId: target.node.node_id,
        taskId: target.node.native_task_id,
        targetAgentId: target.task.targetAgentId
      },
      providerBinding,
      adapter,
      prompt,
      maxAttempts: target.task.maxAttempts,
      turns: this.turns,
      persistProviderResult: this.deps.persistProviderResult,
      persistProviderArtifacts: this.deps.persistProviderArtifacts,
      taskOutput: target.task.output,
      timestamp: () => this.timestamp()
    })
  }

  /** Recovery and approval continuation must not leave an unhandled provider failure. */
  private async drive(binding: NativeWorkflowExecutionBinding): Promise<void> {
    try {
      await this.driveRun(binding.workflow_run_id)
    } catch (error: unknown) {
      failNativeWorkflowDrive({ db: this.deps.orchestrationDb, binding, error })
      notifyNativeWorkflowSettlement(binding.workflow_run_id, this.deps.onRunSettled)
    }
  }

  private project(binding: NativeWorkflowExecutionBinding): WorkflowRunRecord {
    return projectNativeWorkflowRun(this.deps.orchestrationDb, binding)
  }

  private timestamp = (): string => this.now().toISOString()
}
export type { NativeWorkflowExecutionAuthorityDeps } from './native-workflow-execution-authority-deps'
