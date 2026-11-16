import type { N8nReviewAuthorityDependencies } from './n8n-review-authority-dependencies'
import * as setupRecovery from './n8n-review-setup-recovery'
import {
  readN8nReviewDispatchTransport,
  assertN8nReviewDispatchTransport,
  readN8nReviewEngineTransport
} from './n8n-review-dispatch-transport'
import type { WorkflowReviewPreparedRun } from '../workflow/workflow-review-prepared-run'
import type { NativeWorkflowNodeExecution } from '../workflow-v2/native-workflow-execution-binding-repository'
import type { N8nAgentTaskSubmission } from './n8n-native-agent-task'
import type { N8nReviewRuntime } from './n8n-review-runtime'
import type { N8nReviewLaunch } from './n8n-review-launch-types'
import { N8nExecutionSummarySchema } from '../../shared/workflow-n8n-engine-types'
import { N8nReviewExecutionReader } from './n8n-review-execution-reader'
import { prepareN8nReviewLaunch } from './n8n-review-launch-preparation'
import { assertN8nReviewOrigin } from './n8n-review-origin'
import { admitN8nReviewPrompt } from './n8n-review-prompt-admission'
import { N8nExecutionControlOwner } from './n8n-execution-controls'
import { publishPreparedN8nReviewLaunch } from './n8n-review-launch-publication'
import { N8nReviewNativeSessions } from './n8n-review-session-preparation'
import { groundN8nReviewWorkspaces } from './n8n-review-execution-workspace'

/** Production review writer. n8n owns the graph; the existing native queue owns provider turns. */
export class N8nWorkflowReviewAuthority {
  private readonly nativePreparations: N8nReviewNativeSessions
  private runtime: N8nReviewRuntime | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private observing = false
  private observeRequested = false
  private closed = false
  private readonly reader: N8nReviewExecutionReader
  constructor(private readonly deps: N8nReviewAuthorityDependencies) {
    this.reader = new N8nReviewExecutionReader(deps.kernel, deps.queue)
    setupRecovery.markN8nReviewLaunchesInterruptedBeforeStart(deps.kernel, this.timestamp())
    this.nativePreparations = new N8nReviewNativeSessions(
      deps.kernel,
      deps.adapters,
      deps.waitForExecutionWorkspaceSetup
    )
  }
  attachRuntime(runtime: N8nReviewRuntime) {
    this.runtime = runtime
    runtime.host.setReviewAdmissionVerifier((request) => this.verifyAdmission(request))
    runtime.host.setReviewEvidenceObserver(() => this.observeSoon())
    this.observeSoon()
  }
  observeFeedback(): void {
    this.observeSoon()
  }
  get(runId: string) {
    return this.reader.get(runId)
  }
  list() {
    return this.reader.list()
  }
  getExecutionIdentity(runId: string) {
    return this.reader.getExecutionIdentity(runId)
  }
  getNodeExecutionIdentity(runId: string, nodeId: string) {
    return this.reader.getNodeExecutionIdentity(runId, nodeId)
  }
  async assertAdmissionAvailable() {
    await this.transport()
  }

  async startPrepared(
    input: WorkflowReviewPreparedRun,
    assertCurrent?: () => void,
    admittedTargets?: ReadonlyMap<string, NativeWorkflowNodeExecution>
  ) {
    assertCurrent = setupRecovery.guardN8nReviewPreparation(() => this.closed, assertCurrent)
    const transport = await this.transport()
    assertCurrent?.()
    const existing = this.deps.kernel.getN8nReviewLaunch(input.request.workflowRunId)
    if (existing) {
      throw new Error('n8n_review_launch_reconcile_required')
    }
    const grounded = await prepareN8nReviewLaunch(
      input,
      this.deps,
      transport,
      this.timestamp(),
      admittedTargets
    )
    assertCurrent?.()
    let launch = this.deps.kernel.putN8nReviewLaunch(grounded)
    try {
      launch = await this.nativePreparations.prepare(launch, assertCurrent)
    } finally {
      this.observeSoon()
    }
    await publishPreparedN8nReviewLaunch(launch, {
      kernel: this.deps.kernel,
      transport,
      timestamp: () => this.timestamp(),
      assertTransport: (value) => this.assertTransport(value),
      assertCurrent,
      bindExecution: (value, id) => this.bindExecution(value, id)
    })
    return this.requireRun(launch.workflowRunId)
  }

  async resumePreparation(runId: string, assertCurrent?: () => void) {
    assertCurrent = setupRecovery.guardN8nReviewPreparation(() => this.closed, assertCurrent)
    const transport = await this.transport()
    const launch = this.deps.kernel.getN8nReviewLaunch(runId)
    if (
      !launch ||
      launch.engineCreationRequestedAt ||
      launch.engineWorkflow ||
      !launch.targets.some((target) => target.sessionCreation)
    ) {
      throw new Error('n8n_review_launch_reconcile_required')
    }
    assertCurrent?.()
    const grounded = await groundN8nReviewWorkspaces(
      launch,
      this.deps.agents,
      this.deps.resolveExecutionWorkspace,
      true
    )
    assertCurrent?.()
    const ready = await this.nativePreparations.prepare(grounded, assertCurrent)
    await publishPreparedN8nReviewLaunch(ready, {
      kernel: this.deps.kernel,
      transport,
      timestamp: () => this.timestamp(),
      assertTransport: (value) => this.assertTransport(value),
      assertCurrent,
      bindExecution: (value, id) => this.bindExecution(value, id)
    })
    this.observeSoon()
  }

  async verifyAdmission(request: N8nAgentTaskSubmission) {
    const origin = request.reviewOrigin
    const launch = origin && this.deps.kernel.getN8nReviewLaunch(origin.workflowRunId)
    const intent = launch && this.deps.kernel.getWorkflowReviewIntent(launch.intentId)
    if (
      !launch ||
      !intent ||
      origin?.intentId !== launch.intentId ||
      !['claimed', 'dispatched', 'uncertain'].includes(intent.status) ||
      intent.workflowRunId !== launch.workflowRunId ||
      intent.executionPlanHash !== launch.executionPlanHash ||
      intent.definitionVersion !== launch.definitionVersion ||
      request.engineConnectionId !== launch.engineConnectionId
    ) {
      throw new Error('n8n_review_execution_mismatch')
    }
    const host = this.runtime?.host.status()
    if (
      !host?.running ||
      !host.capabilities.output ||
      host.connectionId !== launch.bridge.connectionId
    ) {
      throw new Error('n8n_review_runtime_unavailable')
    }
    const bound = await this.bindExecution(launch, request.executionId)
    return admitN8nReviewPrompt(bound, request, this.reader)
  }

  async refresh(runId: string) {
    const launch = this.deps.kernel.getN8nReviewLaunch(runId)
    if (!launch?.triggerRequestedAt || !launch.engineWorkflow) {
      return this.get(runId)
    }
    if (launch.execution) {
      await this.bindExecution(launch, launch.execution.executionId)
    } else {
      const transport = await this.assertEngine(launch)
      const page = await transport.client.listExecutions({
        workflowId: launch.engineWorkflow.workflowId,
        limit: 250
      })
      const matches: string[] = []
      for (const candidate of page.data) {
        const execution = await transport.client.getExecutionSnapshot(candidate.id)
        try {
          assertN8nReviewOrigin(launch, execution)
          matches.push(execution.id)
        } catch {
          /* Other executions cannot bind this intent. */
        }
      }
      if (matches.length > 1 || page.nextCursor) {
        throw new Error('n8n_review_recovery_unverifiable')
      }
      if (matches[0]) {
        await this.bindExecution(launch, matches[0])
      }
    }
    this.deps.onEvidence?.()
    return this.get(runId)
  }

  async cancel(input: { workflowRunId: string }) {
    const launch = this.deps.kernel.getN8nReviewLaunch(input.workflowRunId)
    if (!launch?.execution) {
      throw new Error('n8n_review_execution_unverifiable')
    }
    const transport = await this.assertEngine(launch)
    await new N8nExecutionControlOwner(
      transport.client,
      transport.runtime.host,
      launch.engineConnectionId
    ).cancel(launch.execution.executionId)
    await this.refresh(input.workflowRunId)
    return this.requireRun(input.workflowRunId)
  }
  close() {
    this.closed = true
    if (this.timer) {
      clearTimeout(this.timer)
    }
    this.timer = null
  }

  private async bindExecution(launch: N8nReviewLaunch, id: string) {
    const transport = await this.assertEngine(launch)
    const snapshot = await transport.client.getExecutionSnapshot(id)
    await this.assertEngine(launch)
    assertN8nReviewOrigin(launch, snapshot)
    return this.deps.kernel.putN8nReviewLaunch({
      ...launch,
      execution: {
        engineConnectionId: launch.engineConnectionId,
        executionId: snapshot.id,
        workflowId: snapshot.workflowId,
        versionId: launch.engineWorkflow!.versionId
      },
      engineEvidence: N8nExecutionSummarySchema.parse(snapshot),
      observedAt: this.timestamp()
    })
  }
  private transport() {
    return readN8nReviewDispatchTransport(this.runtime, this.closed)
  }
  private assertTransport(launch: N8nReviewLaunch) {
    return assertN8nReviewDispatchTransport(launch, this.runtime, this.closed)
  }
  private assertEngine(launch: N8nReviewLaunch) {
    return readN8nReviewEngineTransport(launch, this.runtime, this.closed)
  }
  private requireRun(runId: string) {
    const run = this.get(runId)
    if (!run) {
      throw new Error('n8n_review_run_missing')
    }
    return run
  }
  private timestamp() {
    return (this.deps.now?.() ?? new Date()).toISOString()
  }
  private observeSoon() {
    if (this.closed || this.timer) {
      return
    }
    if (this.observing) {
      this.observeRequested = true
      return
    }
    this.timer = setTimeout(() => {
      this.timer = null
      void this.observe()
    }, 2000)
    this.timer.unref()
  }
  private async observe() {
    if (this.closed) {
      return
    }
    this.observing = true
    let active = false
    try {
      active = await setupRecovery.resumeN8nReviewSetupPreparations(
        this.deps.kernel,
        (id, assertCurrent) => this.resumePreparation(id, assertCurrent)
      )
      for (const launch of this.deps.kernel.listN8nReviewLaunches()) {
        if (
          !launch.triggerRequestedAt ||
          ['completed', 'failed', 'cancelled'].includes(
            this.get(launch.workflowRunId)?.status ?? ''
          )
        ) {
          continue
        }
        active = true
        try {
          await this.refresh(launch.workflowRunId)
        } catch {
          /* Loss of contact leaves the original execution unverifiable; it is never resent. */
        }
        if (this.closed) {
          return
        }
      }
      this.deps.onEvidence?.()
      active ||= this.deps.hasPendingFeedback?.() === true
    } finally {
      this.observing = false
      const requested = this.observeRequested
      this.observeRequested = false
      if (active || requested) {
        this.observeSoon()
      }
    }
  }
}
