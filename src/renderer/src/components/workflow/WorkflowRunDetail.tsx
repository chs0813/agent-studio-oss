import { Loader2, Square } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import type { TaskBusReadModel } from '../../../../shared/agent-studio/task-bus-types'
import type { WorkflowExecutionDetail } from '../../../../shared/agent-studio/workflow-execution-detail'
import type {
  WorkflowNodeDefinition,
  WorkflowNodeRun,
  WorkflowRunRecord
} from '../../../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'
import { WorkflowExecutionEvidence } from './WorkflowExecutionEvidence'
import { WorkflowNodeArtifacts } from './WorkflowNodeArtifacts'
import { WorkflowReferenceSummary } from './WorkflowReferenceSummary'
import { WorkflowReviewDeliveryControl } from './WorkflowReviewDeliveryControl'
import { WorkflowRegressionSample } from './WorkflowRegressionSample'
import { formatWorkflowStatus } from './workflow-ui-utils'

type WorkflowRunDetailProps = {
  run: WorkflowRunRecord | null
  executionDetail?: WorkflowExecutionDetail | null
  taskByRunId: ReadonlyMap<string, TaskBusReadModel>
  agents: readonly ManagedAgentInstance[]

  cancellationPending?: boolean

  onOpenApproval?: () => void

  onCancel?(): void
}

function statusVariant(status: string): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (status === 'completed') {
    return 'default'
  }
  if (status === 'failed' || status === 'blocked' || status === 'cancelled') {
    return 'destructive'
  }
  return status === 'waiting_approval' ? 'secondary' : 'outline'
}

function describeNode(node: WorkflowNodeRun): string {
  if (node.kind === 'fan_in') {
    return translate('agentStudio.workflow.fanIn', 'Wait for all upstream nodes to complete')
  }
  if (node.kind === 'approval') {
    return translate('agentStudio.workflow.approval', 'Human approval required to continue')
  }
  return translate('agentStudio.workflow.task', 'Dispatch tasks to bound Agents')
}

function WorkflowDebugSnapshot({
  definition,
  node,
  receipt,
  runUpdatedAt
}: {
  definition: WorkflowNodeDefinition | undefined
  node: WorkflowNodeRun
  receipt: TaskBusReadModel | undefined
  runUpdatedAt: string
}): React.JSX.Element {
  const bindingNames = Object.keys(definition?.task?.bindings ?? {}).sort()
  const fanInInputNames = Object.keys(definition?.fanIn?.inputs ?? {}).sort()
  const outputRefs = [
    ...(node.resultRefs ?? []).map(
      (reference) => `Result · ${reference.kind} · ${reference.refId}`
    ),
    ...(node.artifactRefs ?? []).map(
      (reference) => `Artifact · ${reference.kind} · ${reference.refId}`
    ),
    ...(node.valueRefs ?? []).map((reference) => `Value · ${reference.kind} · ${reference.refId}`)
  ]
  const declaredInput = definition?.task?.prompt ?? definition?.approvalPrompt ?? null

  return (
    <details className="mt-3 rounded-md border bg-muted/20 p-2" data-workflow-debug-snapshot>
      <summary className="cursor-pointer text-[11px] font-medium">
        {translate('agentStudio.workflow.debugSnapshot', 'Debug snapshot')}
      </summary>
      <div className="mt-2 space-y-3 text-[11px]">
        <section>
          <p className="font-medium">
            {translate('agentStudio.workflow.declaredInput', 'Declared input (read-only)')}
          </p>
          {declaredInput ? (
            <pre className="mt-1 whitespace-pre-wrap break-words rounded bg-background p-2 font-sans">
              {declaredInput}
            </pre>
          ) : (
            <p className="text-muted-foreground">
              {translate(
                'agentStudio.workflow.inputUnknown',
                'No input body can be persistently verified.'
              )}
            </p>
          )}
          {bindingNames.length > 0 ? (
            <p className="mt-1 text-muted-foreground">
              {translate('agentStudio.workflow.bindingNames', 'Binding keys')}：
              {bindingNames.join(', ')}
            </p>
          ) : null}
          {fanInInputNames.length > 0 ? (
            <p className="mt-1 text-muted-foreground">
              {translate('agentStudio.workflow.fanInInputNames', 'Fan-in input keys')}：
              {fanInInputNames.join(', ')}
            </p>
          ) : null}
        </section>
        <section>
          <p className="font-medium">
            {translate('agentStudio.workflow.persistedOutputs', 'Persisted output references')}
          </p>
          {outputRefs.length > 0 ? (
            <ul className="mt-1 space-y-1 text-muted-foreground">
              {outputRefs.map((reference) => (
                <li key={reference} className="break-all">
                  {reference}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">
              {translate('agentStudio.workflow.outputsUnknown', 'No persisted output references.')}
            </p>
          )}
        </section>
        <section>
          <p className="font-medium">
            {translate('agentStudio.workflow.persistedTimeline', 'Persisted state timeline')}
          </p>
          <ul className="mt-1 space-y-1 text-muted-foreground">
            <li>{`${translate('agentStudio.workflow.timelineNode', 'Node')} · ${formatWorkflowStatus(node.status)} · ${node.updatedAt}`}</li>
            {receipt ? (
              <li>{`${translate('agentStudio.workflow.timelineTaskBus', 'Task Bus')} · ${formatWorkflowStatus(receipt.status)} · ${receipt.updatedAt}`}</li>
            ) : null}
            {node.approvedAt ? (
              <li>{`${translate('agentStudio.workflow.timelineApproval', 'Approval')} · ${node.approvedAt}`}</li>
            ) : null}
            <li>{`${translate('agentStudio.workflow.timelineRun', 'Run')} · ${runUpdatedAt}`}</li>
          </ul>
          <p className="mt-1 text-muted-foreground">
            {translate(
              'agentStudio.workflow.timelineProjectionOnly',
              'Shows only the current persisted projection; unstored historical checkpoints remain unknown and are not inferred from the current state.'
            )}
          </p>
        </section>
      </div>
    </details>
  )
}

export function WorkflowRunDetail({
  run,
  executionDetail,
  taskByRunId,
  agents,
  cancellationPending = false,
  onOpenApproval,
  onCancel
}: WorkflowRunDetailProps): React.JSX.Element {
  return (
    <section
      className="space-y-2 border-t pt-4"
      aria-labelledby="workflow-detail-title"
      data-execution-authority={executionDetail?.executionAuthority ?? 'task-ledger-fallback'}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id="workflow-detail-title" className="text-sm font-semibold">
          {translate('agentStudio.workflow.details', 'Run details')}
        </h3>
        <div className="flex items-center gap-2">
          {onCancel &&
          (run?.executionAuthority === 'native_orchestration' ||
            (run?.executionAuthority === 'n8n' && run.n8nExecution)) &&
          (run.status === 'queued' || run.status === 'running') ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={cancellationPending}
              onClick={onCancel}
            >
              {cancellationPending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Square className="size-3.5" />
              )}
              {cancellationPending
                ? translate('agentStudio.workflow.cancelling', 'Cancelling…')
                : translate('agentStudio.workflow.cancel', 'Cancel run')}
            </Button>
          ) : null}
          {executionDetail ? (
            <Badge variant="outline">
              {translate('agentStudio.workflow.projectionOnly', 'Projection only')}
            </Badge>
          ) : null}
        </div>
      </div>
      {run && (run.definitionVersion || run.executionPlanHash) ? (
        <div
          className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground"
          data-workflow-run-plan
        >
          {run.definitionVersion ? (
            <span>
              {translate(
                'agentStudio.workflow.definitionVersionValue',
                'Definition version: v{{version}}',
                { version: run.definitionVersion }
              )}
            </span>
          ) : null}
          {run.executionPlanHash ? (
            <code
              className="min-w-0 max-w-full break-all"
              title={translate(
                'agentStudio.workflow.executionPlanHash',
                'Compiled execution plan hash'
              )}
            >
              {translate('agentStudio.workflow.planHash', 'Plan hash')}：{run.executionPlanHash}
            </code>
          ) : null}
        </div>
      ) : null}
      {!run ? (
        <p className="text-xs text-muted-foreground">
          {translate(
            'agentStudio.workflow.selectRun',
            'Select a run record to view nodes and receipts.'
          )}
        </p>
      ) : (
        <div className="space-y-2" data-workflow-run-detail>
          <WorkflowReviewDeliveryControl workflowRunId={run.workflowRunId} />
          {run.nodes.map((node) => {
            const definition = run.definition.nodes.find((item) => item.id === node.nodeId)
            const projectedTask = executionDetail?.nodes.find(
              (detailNode) => detailNode.node.nodeId === node.nodeId
            )?.task
            const receipt = projectedTask ?? (node.runId ? taskByRunId.get(node.runId) : undefined)
            const awaitingDecision = node.kind === 'approval' && node.status === 'waiting_approval'

            const structuredOutput = definition?.task?.output?.mode === 'structured'
            const outputStatus = structuredOutput
              ? node.valueRefs?.length
                ? translate('agentStudio.workflow.outputValidated', 'Machine output verified')
                : translate(
                    'agentStudio.workflow.outputNotValidated',
                    'Machine output not verified'
                  )
              : translate(
                  'agentStudio.workflow.outputContractAbsent',
                  'Machine acceptance contract not declared'
                )
            return (
              <article key={node.nodeId} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {definition?.title ?? node.nodeId}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{describeNode(node)}</p>
                  </div>
                  <Badge variant={statusVariant(node.status)}>
                    {formatWorkflowStatus(node.status)}
                  </Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
                  <span>
                    {translate('agentStudio.workflow.attempts', 'Attempts')}：{node.attempts}
                  </span>
                  {receipt ? (
                    <span>
                      {translate('agentStudio.workflow.taskBusReceipt', 'Task Bus receipt')}：
                      {formatWorkflowStatus(receipt.status)}
                    </span>
                  ) : null}
                  {receipt?.blockedDiagnostic ? (
                    <span>
                      {translate(
                        'agentStudio.workflow.taskBusDiagnosticValue',
                        'Dispatch diagnostic: {{stage}}/{{code}}',
                        {
                          stage: receipt.blockedDiagnostic.stage,
                          code: receipt.blockedDiagnostic.code
                        }
                      )}
                    </span>
                  ) : null}
                  {node.failureReason ? (
                    <span className="text-destructive">{node.failureReason}</span>
                  ) : null}
                </div>
                {node.kind === 'task' ? (
                  <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                    <Badge variant="outline">{outputStatus}</Badge>
                    <Badge variant="outline">
                      {translate(
                        'agentStudio.workflow.businessUnknown',
                        'Business acceptance: unknown'
                      )}
                    </Badge>
                  </div>
                ) : null}
                {node.kind === 'approval' ? (
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    {node.approvedBy
                      ? translate(
                          'agentStudio.workflow.operationalApprovalRecorded',
                          'Operational approval recorded: continuation under the current input and plan is allowed; this is not equivalent to business acceptance.'
                        )
                      : translate(
                          'agentStudio.workflow.operationalApprovalPending',
                          'Operational approval is used to allow or reject continued execution; business acceptance remains unknown.'
                        )}
                  </p>
                ) : null}
                {receipt ? (
                  <WorkflowExecutionEvidence node={node} receipt={receipt} agents={agents} />
                ) : (
                  <WorkflowNodeArtifacts run={run} node={node} agents={agents} />
                )}
                <WorkflowDebugSnapshot
                  definition={definition}
                  node={node}
                  receipt={receipt}
                  runUpdatedAt={run.updatedAt}
                />
                <WorkflowReferenceSummary run={run} node={node} />
                <WorkflowRegressionSample run={run} node={node} />
                {awaitingDecision && onOpenApproval ? (
                  <Button size="sm" variant="outline" onClick={onOpenApproval}>
                    {translate(
                      'agentStudio.workflowLaunch.approvalQueue',
                      'Open the original approval queue'
                    )}
                  </Button>
                ) : null}
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
