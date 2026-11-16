import type { NativeWorkflowExecutionAuthority } from '../workflow-v2/native-workflow-execution-authority'
import type { N8nWorkflowReviewAuthority } from '../workflow-n8n/n8n-workflow-review-authority'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { WorkflowCancelRequestSchema } from '../../shared/agent-studio/workflow-types'
import type { WorkflowReviewExecutionReader } from './workflow-review-execution-reader'

/** New review writes have one owner; historical native runs keep their original reader/control. */
export class WorkflowReviewExecutionRouter {
  constructor(
    private readonly kernel: Pick<
      CollaborationKernelRepository,
      'getN8nReviewLaunch' | 'listN8nReviewLaunches'
    >,
    private readonly n8n: Pick<
      N8nWorkflowReviewAuthority,
      | 'get'
      | 'getExecutionIdentity'
      | 'getNodeExecutionIdentity'
      | 'list'
      | 'cancel'
      | 'startPrepared'
      | 'assertAdmissionAvailable'
    > &
      Partial<Pick<N8nWorkflowReviewAuthority, 'resumePreparation'>>,
    private readonly native: WorkflowReviewExecutionReader &
      Pick<NativeWorkflowExecutionAuthority, 'list' | 'cancel'>
  ) {}
  assertAdmissionAvailable() {
    return this.n8n.assertAdmissionAvailable()
  }
  startPrepared(...args: Parameters<N8nWorkflowReviewAuthority['startPrepared']>) {
    return this.n8n.startPrepared(...args)
  }
  resumePreparation(runId: string, assertCurrent?: () => void) {
    return (
      this.n8n.resumePreparation?.(runId, assertCurrent) ??
      Promise.reject(new Error('n8n_review_launch_reconcile_required'))
    )
  }
  get(runId: string) {
    return this.owner(runId).get(runId)
  }
  getExecutionIdentity(runId: string) {
    return this.owner(runId).getExecutionIdentity(runId)
  }
  getNodeExecutionIdentity(runId: string, nodeId: string) {
    return this.owner(runId).getNodeExecutionIdentity(runId, nodeId)
  }
  list() {
    const migrated = new Set(
      this.kernel.listN8nReviewLaunches().map((launch) => launch.workflowRunId)
    )
    const nativeRuns = this.native.list()
    if (nativeRuns.some((run) => migrated.has(run.workflowRunId))) {
      throw new Error('workflow_execution_authority_conflict')
    }
    return [...this.n8n.list(), ...nativeRuns]
  }
  cancel(input: unknown) {
    const request = WorkflowCancelRequestSchema.parse(input)
    return this.owner(request.workflowRunId).cancel(request)
  }
  private owner(runId: string) {
    if (!this.kernel.getN8nReviewLaunch(runId)) {
      return this.native
    }
    if (this.native.get(runId)) {
      throw new Error('workflow_execution_authority_conflict')
    }
    return this.n8n
  }
}
