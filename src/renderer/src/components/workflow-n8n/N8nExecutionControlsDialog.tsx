import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type {
  N8nEngineApi,
  N8nExecutionSummary
} from '../../../../shared/workflow-n8n-engine-types'
import type { N8nExecutionControls } from '../../../../shared/workflow-n8n-execution-controls'
import {
  canCancelN8nExecution,
  canRetryN8nExecution,
  isN8nNativeTaskUnverifiable,
  n8nNativeTaskControls
} from '../../../../shared/workflow-n8n-execution-controls'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '@/components/ui/dialog'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'

type ControlApi = Pick<
  N8nEngineApi,
  'getExecutionControls' | 'decideExecution' | 'cancelExecution'
> &
  Partial<Pick<N8nEngineApi, 'retryExecution'>>
export function N8nExecutionControlsDialog({
  api,
  run,
  onChanged,
  initiallyOpen = false,
  onClosed,
  reviewOriginal
}: {
  api: ControlApi
  run: N8nExecutionSummary
  onChanged: () => void
  initiallyOpen?: boolean
  onClosed?: () => void
  reviewOriginal?: (execution: N8nExecutionSummary) => void
}): React.JSX.Element {
  const mounted = useMountedRef()
  const currentRun = useRef(run)
  const [open, setOpen] = useState(initiallyOpen)
  const [controls, setControls] = useState<N8nExecutionControls | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const notesId = useId()
  const [draft, setDraft] = useState<{ approvalRef?: string; notes: string } | null>(null)
  const notes = draft && draft.approvalRef === controls?.businessApprovalRef ? draft.notes : ''
  const refresh = useCallback(async () => {
    setControls(null)
    setBusy(true)
    setError(null)
    try {
      const next = await api.getExecutionControls(currentRun.current.id)
      if (mounted.current) {
        setControls(next)
      }
    } catch {
      if (mounted.current) {
        setError(
          translate(
            'agentStudio.n8nControls.readError',
            'Unable to verify execution controls. Refresh or open the original execution details.'
          )
        )
      }
    } finally {
      if (mounted.current) {
        setBusy(false)
      }
    }
  }, [api, mounted])
  useEffect(() => {
    if (open) {
      void refresh()
    }
  }, [open, refresh])
  const mutate = async (action: () => Promise<N8nExecutionControls>) => {
    setBusy(true)
    setError(null)
    try {
      const next = await action()
      if (mounted.current) {
        currentRun.current = next.execution
        setControls(next)
        onChanged()
      }
    } catch {
      if (mounted.current) {
        setControls(null)
        setError(
          translate(
            'agentStudio.n8nControls.actionError',
            'The outcome could not be confirmed. Refresh before repeating the action.'
          )
        )
      }
    } finally {
      if (mounted.current) {
        setBusy(false)
      }
    }
  }
  const cancellable = controls && canCancelN8nExecution(controls)
  return (
    <>
      {!initiallyOpen && (
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          {translate('agentStudio.n8nControls.open', 'Execution controls')}
        </Button>
      )}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!busy) {
            setOpen(next)
            if (!next) {
              onClosed?.()
            }
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {translate('agentStudio.n8nControls.open', 'Execution controls')} #
              {currentRun.current.id}
            </DialogTitle>
            <DialogDescription>
              {translate(
                'agentStudio.n8nControls.description',
                'Business approval resumes the original n8n wait. Cancellation verifies the original Agent receipt before stopping the workflow.'
              )}
            </DialogDescription>
          </DialogHeader>
          {reviewOriginal && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setOpen(false)
                onClosed?.()
                reviewOriginal(currentRun.current)
              }}
            >
              {translate('agentStudio.n8nControls.review', 'Review original execution result')}
            </Button>
          )}
          {controls && (
            <>
              <p>
                {translate('agentStudio.n8nControls.workflowStatus', 'Workflow status')}:{' '}
                {controls.execution.status}
              </p>
              {controls.nativeTasks && controls.nativeTasks.length > 1
                ? controls.nativeTasks.map((entry) => (
                    <p key={entry.identityKey}>
                      {entry.managedAgentId} · {entry.nodeId}:{' '}
                      {entry.task.state === 'known' ? entry.task.status : entry.task.state}
                    </p>
                  ))
                : controls.nativeTask.state === 'known' && (
                    <p>
                      {translate('agentStudio.n8nControls.agentStatus', 'Native task status')}:{' '}
                      {controls.nativeTask.status}
                    </p>
                  )}
              {n8nNativeTaskControls(controls).some(isN8nNativeTaskUnverifiable) ? (
                <p role="status">
                  {translate(
                    'agentStudio.n8nControls.unverifiable',
                    'The native execution host cannot confirm the task state. This is not an exit receipt.'
                  )}
                </p>
              ) : null}
              {controls.cancellationPending && (
                <p role="status">
                  {translate(
                    'agentStudio.n8nControls.cancelPending',
                    'Cancellation was requested. Refresh to check for the native terminal receipt; the workflow is still running.'
                  )}
                </p>
              )}
              {controls.businessApproval && controls.businessApprovalPrompt && (
                <p className="whitespace-pre-wrap">{controls.businessApprovalPrompt}</p>
              )}
              {controls.businessApproval && !controls.businessApprovalRef && (
                <p role="status">
                  {translate(
                    'agentStudio.n8nControls.readError',
                    'Unable to verify execution controls. Refresh or open the original execution details.'
                  )}
                </p>
              )}
              {controls.businessApproval && (
                <div className="space-y-3">
                  {controls.businessApprovalPreviousNotes !== undefined && (
                    <p className="whitespace-pre-wrap">
                      {translate('agentStudio.n8nControls.previousNotes', 'Previous review notes')}
                      {': '}
                      {controls.businessApprovalPreviousNotes}
                    </p>
                  )}
                  <div className="space-y-2">
                    <Label htmlFor={notesId}>
                      {translate('agentStudio.n8nControls.notes', 'Review notes (optional)')}
                    </Label>
                    <Textarea
                      id={notesId}
                      maxLength={10_000}
                      value={notes}
                      disabled={busy || !controls.businessApprovalRef}
                      onChange={(event) =>
                        setDraft({
                          approvalRef: controls.businessApprovalRef,
                          notes: event.target.value
                        })
                      }
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      disabled={busy || !controls.businessApprovalRef}
                      onClick={() =>
                        void mutate(() =>
                          api.decideExecution(
                            currentRun.current.id,
                            'approved',
                            controls.businessApprovalRef,
                            notes || undefined
                          )
                        )
                      }
                    >
                      {translate('agentStudio.n8nControls.approve', 'Approve business result')}
                    </Button>
                    {controls.businessApprovalDecisions?.includes('revise') && (
                      <Button
                        variant="outline"
                        disabled={busy || !controls.businessApprovalRef}
                        onClick={() =>
                          void mutate(() =>
                            api.decideExecution(
                              currentRun.current.id,
                              'revise',
                              controls.businessApprovalRef,
                              notes || undefined
                            )
                          )
                        }
                      >
                        {translate('agentStudio.n8nControls.revise', 'Request changes')}
                      </Button>
                    )}
                    {(controls.businessApprovalDecisions ?? ['approved', 'rejected']).includes(
                      'rejected'
                    ) && (
                      <Button
                        variant="outline"
                        disabled={busy || !controls.businessApprovalRef}
                        onClick={() =>
                          void mutate(() =>
                            api.decideExecution(
                              currentRun.current.id,
                              'rejected',
                              controls.businessApprovalRef,
                              notes || undefined
                            )
                          )
                        }
                      >
                        {translate('agentStudio.n8nControls.reject', 'Reject business result')}
                      </Button>
                    )}
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  disabled={busy || !cancellable}
                  onClick={() => void mutate(() => api.cancelExecution(currentRun.current.id))}
                >
                  {translate('agentStudio.n8nControls.cancel', 'Cancel execution')}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy || !api.retryExecution || !canRetryN8nExecution(controls)}
                  title={
                    !api.retryExecution
                      ? translate(
                          'agentStudio.n8nControls.retryUnavailable',
                          'Retry is unavailable on this host.'
                        )
                      : undefined
                  }
                  onClick={() =>
                    void mutate(async () => {
                      const retry = api.retryExecution
                      if (!retry) {
                        throw new Error('n8n_execution_retry_unavailable')
                      }
                      const next = await retry(currentRun.current.id, false)
                      // Retain the new identity even if its first control read fails.
                      currentRun.current = next
                      return api.getExecutionControls(next.id)
                    })
                  }
                >
                  {translate('agentStudio.n8nControls.retry', 'Retry original workflow')}
                </Button>
              </div>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button variant="ghost" disabled={busy} onClick={() => void refresh()}>
            {translate('agentStudio.n8nControls.refresh', 'Refresh execution state')}
          </Button>
        </DialogContent>
      </Dialog>
    </>
  )
}
