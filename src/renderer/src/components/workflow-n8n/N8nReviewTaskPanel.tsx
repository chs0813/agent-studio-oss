import { useCallback, useEffect, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '@/components/ui/dialog'
import { WorkflowReviewDeliveryControl } from '@/components/workflow/WorkflowReviewDeliveryControl'
import { n8nReviewTaskCopy as copy, n8nReviewTaskFailure } from '@/i18n/n8n-review-task-copy'
import type {
  N8nReviewTaskApi,
  N8nReviewTaskDraft,
  N8nReviewTaskOptions,
  N8nReviewTaskView
} from '../../../../shared/workflow-n8n-review-task'
import { N8nReviewTaskForm } from './N8nReviewTaskForm'
import { useMountedRef } from '@/hooks/useMountedRef'

function status(task: N8nReviewTaskView): string {
  if (task.ticketState) {
    switch (task.ticketState.phase) {
      case 'waiting_followup':
        return copy('waitingSupplement')
      case 'awaiting_lead':
        return copy('awaitingLead')
      case 'accepted':
        return copy('leadAccepted')
      case 'cancelled':
        return copy('taskCancelled')
      case 'returned':
        return copy('rework')
      case 'failed':
        return copy('stopped')
      case 'running':
        break
    }
  }
  if (task.contractStatus === 'delivered') {
    return copy('delivered')
  }
  if (task.contractStatus === 'accepted') {
    return copy('accepted')
  }
  if (task.intentStatus === 'uncertain' || task.intentStatus === 'claimed') {
    return copy('uncertain')
  }
  if (['failed', 'blocked', 'cancelled'].includes(task.runStatus ?? '')) {
    return copy('stopped')
  }
  if (task.runStatus === 'running' || task.runStatus === 'queued') {
    return copy('running')
  }
  if (task.contractStatus === 'rework_requested') {
    return task.round >= task.maxRework ? copy('limit') : copy('rework')
  }
  return task.intentStatus === 'pending' ? copy('pending') : copy('running')
}

export function N8nReviewTaskPanel({
  api,
  openExecution,
  draft
}: {
  api: N8nReviewTaskApi
  openExecution(task: N8nReviewTaskView): void
  draft?: N8nReviewTaskDraft
}): React.JSX.Element {
  const mounted = useMountedRef()
  const [tasks, setTasks] = useState<N8nReviewTaskView[]>([])
  const [options, setOptions] = useState<N8nReviewTaskOptions | null>(null)
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const refresh = useCallback(async () => {
    try {
      const [next, choices] = await Promise.all([api.list(), api.options()])
      if (mounted.current) {
        setTasks(next)
        setOptions(choices)
        setFailed(false)
      }
    } catch {
      if (mounted.current) {
        setFailed(true)
      }
    }
  }, [api, mounted])
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), 3000)
    return () => clearInterval(timer)
  }, [refresh])
  const agentName = (task: N8nReviewTaskView, id: string) =>
    options?.rooms.find((r) => r.id === task.roomId)?.members.find((m) => m.id === id)?.name ?? id
  return (
    <section aria-label={copy('tasks')} className="border-b p-3">
      <header className="flex items-center gap-2">
        <h2 className="flex-1 text-sm font-medium">{copy('tasks')}</h2>
        <Button variant="outline" onClick={() => void refresh()}>
          {copy('refresh')}
        </Button>
        <Button disabled={!options} onClick={() => setOpen(true)}>
          {copy('create')}
        </Button>
      </header>
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {copy('failed')}
        </p>
      ) : null}
      {!tasks.length ? <p className="mt-2 text-xs text-muted-foreground">{copy('empty')}</p> : null}
      <ul className="scrollbar-sleek mt-2 max-h-48 space-y-2 overflow-y-auto">
        {tasks.map((task) => (
          <li key={task.contractId} className="rounded-md border p-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <strong>{task.title}</strong>
              <span>{status(task)}</span>
              <span className="text-muted-foreground">
                {copy('round')}: {task.round} / {task.maxRework}
              </span>
              {task.executionId ? (
                <Button variant="ghost" size="sm" onClick={() => openExecution(task)}>
                  {translate('agentStudio.n8nReviewTask.viewExecution', 'View execution')} #
                  {task.executionId}
                </Button>
              ) : null}
              {!task.ticketId &&
              (task.error ||
                task.intentStatus === 'pending' ||
                ['accepted', 'rework_requested'].includes(task.contractStatus ?? '')) ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={Boolean(busy)}
                  onClick={async () => {
                    setBusy(task.contractId)
                    try {
                      await api.resume({ contractId: task.contractId })
                      await refresh()
                    } catch {
                      if (mounted.current) {
                        setFailed(true)
                      }
                    } finally {
                      if (mounted.current) {
                        setBusy(null)
                      }
                    }
                  }}
                >
                  {copy('resume')}
                </Button>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              {task.ticketId ? (
                <span>{task.ticketId}</span>
              ) : (
                (options?.projects.find((p) => p.id === task.projectId)?.name ?? task.projectId)
              )}{' '}
              · {options?.rooms.find((r) => r.id === task.roomId)?.title ?? task.roomId}
            </p>
            <p className="text-xs text-muted-foreground">
              {copy('roles')}:{' '}
              {[task.executorAgentId, task.reviewerAgentId, task.coordinatorAgentId]
                .map((id) => agentName(task, id))
                .join(' / ')}
            </p>
            {task.error ? (
              <p role="alert" className="text-xs text-destructive">
                {n8nReviewTaskFailure(task.error)}
              </p>
            ) : null}
            {task.workflowRunId && ['accepted', 'delivered'].includes(task.contractStatus ?? '') ? (
              <WorkflowReviewDeliveryControl
                key={task.contractStatus}
                workflowRunId={task.workflowRunId}
              />
            ) : null}
          </li>
        ))}
      </ul>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="scrollbar-sleek max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{copy('create')}</DialogTitle>
            <DialogDescription>{copy('help')}</DialogDescription>
          </DialogHeader>
          {open && options ? (
            <N8nReviewTaskForm
              key={draft ? `${draft.executorAgentId}:${draft.prompt}` : 'manual'}
              draft={draft}
              api={api}
              options={options}
              onCreated={() => {
                setOpen(false)
                void refresh()
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  )
}
