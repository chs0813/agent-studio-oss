import React from 'react'
import { Check, Loader2, Play, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import type { WorkflowRegressionCase } from '../../../../shared/agent-studio/workflow-regression-case'
import type {
  WorkflowNodeRun,
  WorkflowRunRecord
} from '../../../../shared/agent-studio/workflow-types'

type WorkflowRegressionSampleProps = {
  run: WorkflowRunRecord
  node: WorkflowNodeRun
}

function statusLabel(status: WorkflowRegressionCase['status']): string {
  if (status === 'confirmed') {
    return translate('agentStudio.workflow.regressionStatus.confirmed', 'Confirmed')
  }
  if (status === 'rejected') {
    return translate('agentStudio.workflow.regressionStatus.rejected', 'Rejected')
  }
  return translate('agentStudio.workflow.regressionStatus.pending', 'Pending review')
}

/**
 * Keeps failure-to-evaluation promotion explicit. The preview is metadata-only
 * and confirmation is the only path that creates a stable regression case.
 */
export function WorkflowRegressionSample({
  run,
  node
}: WorkflowRegressionSampleProps): React.JSX.Element | null {
  const [record, setRecord] = React.useState<WorkflowRegressionCase | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [working, setWorking] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const eligible = node.kind === 'task' && (node.status === 'failed' || node.status === 'blocked')

  React.useEffect(() => {
    const preview = window.api?.workflow?.previewRegression
    if (!eligible || typeof preview !== 'function') {
      setRecord(null)
      setError(null)
      return
    }
    let active = true
    setLoading(true)
    setError(null)
    void preview({ workflowRunId: run.workflowRunId, nodeId: node.nodeId })
      .then((nextRecord) => {
        if (active) {
          setRecord(nextRecord)
        }
      })
      .catch(() => {
        if (active) {
          setRecord(null)
          setError(
            translate(
              'agentStudio.workflow.regressionUnavailable',
              'Regression preview is unavailable for this run.'
            )
          )
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [eligible, node.nodeId, run.workflowRunId])

  if (!eligible || (record === null && !loading && error === null)) {
    return null
  }

  const confirm = async (): Promise<void> => {
    if (
      !record ||
      record.status !== 'pending' ||
      typeof window.api?.workflow?.confirmRegression !== 'function'
    ) {
      return
    }
    setWorking(true)
    setError(null)
    try {
      setRecord(
        await window.api.workflow.confirmRegression({
          caseId: record.caseId,
          actorId: 'studio:local-user'
        })
      )
    } catch {
      setError(
        translate('agentStudio.workflow.regressionConfirmFailed', 'Could not confirm this sample.')
      )
    } finally {
      setWorking(false)
    }
  }

  const reject = async (): Promise<void> => {
    if (
      !record ||
      record.status !== 'pending' ||
      typeof window.api?.workflow?.rejectRegression !== 'function'
    ) {
      return
    }
    setWorking(true)
    setError(null)
    try {
      setRecord(
        await window.api.workflow.rejectRegression({
          caseId: record.caseId,
          actorId: 'studio:local-user',
          rejectionCode: 'not_actionable'
        })
      )
    } catch {
      setError(
        translate('agentStudio.workflow.regressionRejectFailed', 'Could not reject this sample.')
      )
    } finally {
      setWorking(false)
    }
  }

  const evaluate = async (): Promise<void> => {
    if (
      !record ||
      record.status !== 'confirmed' ||
      record.evaluation ||
      typeof window.api?.workflow?.evaluateRegression !== 'function'
    ) {
      return
    }
    setWorking(true)
    setError(null)
    try {
      setRecord(
        await window.api.workflow.evaluateRegression({
          caseId: record.caseId
        })
      )
    } catch {
      setError(
        translate(
          'agentStudio.workflow.regressionEvaluateFailed',
          'Could not run the deterministic contract checks.'
        )
      )
    } finally {
      setWorking(false)
    }
  }

  return (
    <div
      className="mt-3 space-y-2 rounded-md border border-dashed p-3"
      data-workflow-regression-sample
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium">
          {translate('agentStudio.workflow.regressionSample', 'Regression sample candidate')}
        </p>
        {record ? <Badge variant="outline">{statusLabel(record.status)}</Badge> : null}
      </div>
      {loading ? (
        <p className="text-[11px] text-muted-foreground">
          {translate('agentStudio.workflow.regressionLoading', 'Preparing a redacted preview…')}
        </p>
      ) : null}
      {record ? (
        <>
          <p className="text-[11px] text-muted-foreground">
            {translate(
              'agentStudio.workflow.regressionMetadataOnly',
              'Metadata only: provider prompts, transcripts and failure text are not stored.'
            )}
          </p>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            <span>
              {translate('agentStudio.workflow.regressionReferences', 'Input references')}：
              {record.preview.input.references.length}
            </span>
            <span>
              {translate('agentStudio.workflow.regressionOutput', 'Output')}：
              {record.preview.expected.outputMode}
            </span>
            {record.preview.input.artifacts.length > 0 ? (
              <span>
                {translate('agentStudio.workflow.regressionArtifacts', 'Artifact metadata')}：
                {record.preview.input.artifacts.length}
              </span>
            ) : null}
          </div>
          {record.artifactConfirmation === 'metadata_only_confirmed' ? (
            <p className="text-[11px] text-muted-foreground">
              {translate(
                'agentStudio.workflow.regressionArtifactsConfirmed',
                'Artifact metadata was confirmed; the artifact body was not copied.'
              )}
            </p>
          ) : null}
          {record.evaluation ? (
            <Badge variant={record.evaluation.status === 'passed' ? 'default' : 'destructive'}>
              {record.evaluation.status === 'passed'
                ? translate(
                    'agentStudio.workflow.regressionContractPassed',
                    'Contract checks passed'
                  )
                : translate(
                    'agentStudio.workflow.regressionContractFailed',
                    'Contract checks failed'
                  )}
            </Badge>
          ) : null}
          {record.status === 'pending' ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void confirm()} disabled={working}>
                {working ? <Loader2 className="animate-spin" /> : <Check />}
                {translate('agentStudio.workflow.regressionConfirm', 'Confirm case')}
              </Button>
              <Button size="sm" variant="outline" onClick={() => void reject()} disabled={working}>
                <X />
                {translate('agentStudio.workflow.regressionReject', 'Reject')}
              </Button>
            </div>
          ) : null}
          {record.status === 'confirmed' && !record.evaluation ? (
            <Button size="sm" variant="outline" onClick={() => void evaluate()} disabled={working}>
              {working ? <Loader2 className="animate-spin" /> : <Play />}
              {translate('agentStudio.workflow.regressionEvaluate', 'Run contract checks')}
            </Button>
          ) : null}
        </>
      ) : null}
      {error ? <p className="text-[11px] text-destructive">{error}</p> : null}
    </div>
  )
}
