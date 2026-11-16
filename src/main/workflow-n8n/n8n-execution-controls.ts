import {
  type N8nBusinessDecision,
  type N8nExecutionControls,
  canCancelN8nExecution,
  canRetryN8nExecution,
  isN8nNativeTaskLive,
  isN8nNativeTaskUnverifiable,
  n8nNativeTaskControls,
  representativeN8nNativeTask,
  N8nBusinessApprovalFeedbackSchema,
  N8nBusinessDecisionSchema
} from '../../shared/workflow-n8n-execution-controls'
import { n8nBusinessApprovalControls, n8nHumanReviewControls } from './n8n-human-reask'
import { N8nExecutionSummarySchema } from '../../shared/workflow-n8n-engine-types'
import type { N8nEngineClient } from './n8n-engine-client'
import type { N8nNativeHost } from './n8n-native-host'
import type { N8nLaunchJournal } from '../collaboration-kernel/n8n-launch-journal'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import { assertN8nWorkflowRetryOrigin } from './n8n-workflow-retry-origin'
import { prepareN8nNativeFailureRetry } from './n8n-native-failure-retry'
import { prepareN8nEaselStageRetry } from './n8n-easel-stage-retry'
import {
  assertN8nExecutionLineage,
  assertN8nWorkflowReadLineage,
  bindN8nWorkflowRetry,
  n8nLaunchForExecution,
  n8nReusedOutputIdentity
} from './n8n-workflow-execution-lineage'
import { outputsFromN8nExecution } from './n8n-execution-outputs'
import { N8nExecutionOutputsSchema } from '../../shared/workflow-n8n-execution-outputs'
import { hasOriginalNativeAdmissionRejection } from './n8n-native-admission-rejection'
import {
  businessApprovalResumeUrl,
  businessApprovalRef,
  nativeIdentitiesFromExecution,
  hasStudioNativeTask,
  type N8nExecutionSnapshot
} from './n8n-execution-snapshot'

/** Reads n8n-owned execution data and controls all original accepted native items. */
export class N8nExecutionControlOwner {
  constructor(
    private readonly client: Pick<
      N8nEngineClient,
      | 'getExecutionSnapshot'
      | 'getExecution'
      | 'stopExecution'
      | 'retryExecution'
      | 'resumeBusinessApproval'
    > &
      Partial<Pick<N8nEngineClient, 'getWorkflow' | 'saveWorkflowDraft' | 'getWorkflowVersion'>>,
    private readonly host?: Pick<N8nNativeHost, 'readTask' | 'cancelTask'> &
      Partial<Pick<N8nNativeHost, 'status' | 'retryTask' | 'retryEaselStage'>>,
    private readonly engineConnectionId?:
      | string
      | readonly string[]
      | (() => Promise<readonly string[]>),
    private readonly workflowJournal?: N8nLaunchJournal<N8nWorkflowLaunch>
  ) {}

  async read(id: string): Promise<N8nExecutionControls> {
    const execution = await this.client.getExecutionSnapshot(id)
    await this.verifyScope(execution)
    return this.project(execution)
  }

  async outputs(id: string) {
    const execution = await this.client.getExecutionSnapshot(id)
    await this.verifyScope(execution)
    return N8nExecutionOutputsSchema.parse({
      execution: N8nExecutionSummarySchema.parse(execution),
      outputs: outputsFromN8nExecution(execution)
    })
  }

  async decide(id: string, decision: N8nBusinessDecision, approvalRef?: string, notes?: string) {
    const execution = await this.client.getExecutionSnapshot(id)
    await this.verifyScope(execution)
    const link = businessApprovalResumeUrl(execution)
    if (!link) {
      throw new Error('n8n_business_approval_not_waiting')
    }
    if (!approvalRef) {
      throw new Error('n8n_business_approval_ref_required')
    }
    if (approvalRef !== businessApprovalRef(execution)) {
      throw new Error('n8n_business_approval_ref_mismatch')
    }
    const acceptedDecision = N8nBusinessDecisionSchema.parse(decision)
    if (!n8nHumanReviewControls(execution).decisions.some((value) => value === acceptedDecision)) {
      throw new Error('n8n_business_approval_decision_unsupported')
    }
    const feedback = N8nBusinessApprovalFeedbackSchema.parse({
      approvalRef,
      ...(notes === undefined ? {} : { notes })
    })
    await this.client.resumeBusinessApproval(execution.id, link, acceptedDecision, feedback)
    // A successful resume is an accepted decision, not a fabricated workflow terminal.
    return this.read(id)
  }

  async cancel(id: string): Promise<N8nExecutionControls> {
    const execution = await this.client.getExecutionSnapshot(id)
    await this.verifyScope(execution)
    const controls = await this.project(execution)
    if (n8nNativeTaskControls(controls).some(isN8nNativeTaskUnverifiable)) {
      throw new Error('n8n_native_task_cancel_unverifiable')
    }
    if (!canCancelN8nExecution(controls)) {
      return controls
    }
    let pending = false
    let failure: unknown
    for (const [index, identity] of nativeIdentitiesFromExecution(execution).entries()) {
      const task = controls.nativeTasks?.[index]?.task
      if (!task || !isN8nNativeTaskLive(task)) {
        continue
      }
      if (!this.host) {
        throw new Error('n8n_native_task_cancel_unverifiable')
      }
      try {
        const item = await this.host.cancelTask(identity)
        // An abort request is not an exit receipt; continue cancelling the other actual tasks.
        pending ||= !['completed', 'interrupted', 'cancelled', 'failed'].includes(item.status)
      } catch (error) {
        failure ??= error
      }
    }
    if (failure) {
      throw failure
    }
    const refreshed = await this.read(id)
    if (
      pending ||
      n8nNativeTaskControls(refreshed).some(
        (task) => isN8nNativeTaskLive(task) || isN8nNativeTaskUnverifiable(task)
      )
    ) {
      return { ...refreshed, cancellationPending: true }
    }
    // Preserve an existing n8n terminal receipt when only the native task needed cancellation.
    if (['running', 'waiting', 'new'].includes(refreshed.execution.status)) {
      await this.client.stopExecution(id)
    }
    const result = await this.read(id)
    return {
      ...result,
      cancellationPending: n8nNativeTaskControls(result).some(
        (task) => isN8nNativeTaskLive(task) || isN8nNativeTaskUnverifiable(task)
      )
    }
  }

  async retry(id: string, loadWorkflow: boolean) {
    const execution = await this.client.getExecutionSnapshot(id)
    let launch = await this.verifyScope(execution)
    if (launch?.executionId && launch.executionId !== id) {
      try {
        await assertN8nExecutionLineage(this.client, execution, launch.executionId)
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== 'n8n_native_task_execution_identity_unverifiable'
        ) {
          throw error
        }
        throw new Error('n8n_workflow_retry_not_current')
      }
    }
    if (execution.status !== 'error') {
      throw new Error('n8n_execution_not_retryable')
    }
    const controls = await this.project(execution)
    if (!canRetryN8nExecution(controls)) {
      throw new Error('n8n_native_task_retry_unverifiable')
    }
    if ((launch || controls.nativeTask.state !== 'none') && loadWorkflow) {
      throw new Error('n8n_native_task_retry_definition_changed')
    }
    if (launch && launch.executionId !== id && this.workflowJournal) {
      launch = await bindN8nWorkflowRetry(this.workflowJournal, this.client, launch, execution)
    }
    const businessRetry = await prepareN8nEaselStageRetry(this.client, this.host, launch, execution)
    const migrated = await prepareN8nNativeFailureRetry(
      this.client,
      execution,
      launch?.engineWorkflow?.versionId,
      businessRetry?.nodeId
    )
    for (const identity of nativeIdentitiesFromExecution(execution)) {
      const item = await this.host?.readTask(identity)
      if (item?.status !== 'failed' || item.failureKind !== 'not_sent') {
        continue
      }
      if (!this.host?.retryTask) {
        throw new Error('n8n_native_task_retry_unavailable')
      }
      await this.host.retryTask({ ...identity, itemId: item.id })
    }
    const retried = await this.client.retryExecution(id, migrated || loadWorkflow)
    if (launch && this.workflowJournal) {
      await bindN8nWorkflowRetry(
        this.workflowJournal,
        this.client,
        launch,
        await this.client.getExecutionSnapshot(retried.id)
      )
    }
    return retried
  }

  private async project(execution: N8nExecutionSnapshot): Promise<N8nExecutionControls> {
    const nativeTasks: NonNullable<N8nExecutionControls['nativeTasks']> = []
    const attemptPaths: { baseReportPath: string; attemptReportPath: string }[] = []
    const launch = n8nLaunchForExecution(this.workflowJournal, execution)
    for (const identity of nativeIdentitiesFromExecution(execution)) {
      let task: N8nExecutionControls['nativeTask'] = { state: 'unverifiable' }
      try {
        const item = await this.host?.readTask(identity)
        if (item?.easelRetry) {
          attemptPaths.push(item.easelRetry)
        }
        const receipt = n8nReusedOutputIdentity(launch, identity)
        if (
          receipt &&
          receipt.resultRef.kind === 'provider_message' &&
          item &&
          (item.id !== receipt.queueItemId ||
            item.turnId !== receipt.nativeTurnId ||
            item.binding.sessionId !== receipt.resultRef.sessionId ||
            item.binding.managedAgentId !== receipt.resultRef.ownerAgentId)
        ) {
          throw new Error('n8n_native_task_receipt_changed')
        }
        if (item) {
          task = {
            state: 'known',
            id: item.id,
            managedAgentId: identity.managedAgentId,
            status: item.status,
            ...(item.errorCode ? { errorCode: item.errorCode } : {})
          }
        }
      } catch {
        // A disconnected execution host is not a process-exit receipt.
      }
      const host = this.host?.status?.()
      if (
        task.state === 'unverifiable' &&
        host &&
        hasOriginalNativeAdmissionRejection(execution, host, identity, launch)
      ) {
        task = { state: 'none' }
      }
      nativeTasks.push({
        identityKey: JSON.stringify(identity),
        nodeId: identity.nodeId,
        managedAgentId: identity.managedAgentId,
        task
      })
    }
    return {
      execution: N8nExecutionSummarySchema.parse(execution),
      ...n8nBusinessApprovalControls(execution, attemptPaths),
      nativeTask: nativeTasks.length
        ? representativeN8nNativeTask(nativeTasks.map((entry) => entry.task))
        : { state: hasStudioNativeTask(execution) ? 'unverifiable' : 'none' },
      nativeTasks,
      cancellationPending: false
    }
  }

  private async verifyScope(execution: N8nExecutionSnapshot) {
    const identities = nativeIdentitiesFromExecution(execution)
    const launch = n8nLaunchForExecution(this.workflowJournal, execution)
    if (launch) {
      await assertN8nWorkflowRetryOrigin(this.client, launch, execution)
      await assertN8nWorkflowReadLineage(this.client, launch, execution)
    }
    const accepted =
      typeof this.engineConnectionId === 'function'
        ? await this.engineConnectionId()
        : this.engineConnectionId
    for (const identity of identities) {
      if (
        identity.engineConnectionId &&
        accepted &&
        !(typeof accepted === 'string' ? [accepted] : accepted).includes(
          identity.engineConnectionId
        )
      ) {
        throw new Error('n8n_execution_engine_mismatch')
      }
    }
    for (const originalId of new Set(identities.map((identity) => identity.executionId))) {
      if (
        identities
          .filter((identity) => identity.executionId === originalId)
          .every((identity) => n8nReusedOutputIdentity(launch, identity))
      ) {
        continue
      }
      await assertN8nExecutionLineage(this.client, execution, originalId)
    }
    return launch
  }
}
