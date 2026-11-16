import { CheckCircle2, Circle, Loader2, UserCheck, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { workshopRunCopy as copy, workshopRunFailureCopy } from '@/i18n/workshop-run-copy'
import type { WorkshopRunPhase, WorkshopRunStageState, WorkshopRunView } from './workshop-run-view'

const PHASE_TONE: Record<WorkshopRunPhase, string> = {
  starting: 'bg-muted-foreground',
  running: 'bg-sky-500',
  awaitingReview: 'bg-amber-500',
  succeeded: 'bg-emerald-500',
  failed: 'bg-destructive',
  canceled: 'bg-muted-foreground',
  unknown: 'bg-muted-foreground'
}

function StageIcon({ state }: { state: WorkshopRunStageState }): React.JSX.Element {
  if (state === 'done') {
    return <CheckCircle2 className="size-4 text-emerald-600" aria-hidden />
  }
  if (state === 'running') {
    return <Loader2 className="size-4 animate-spin text-sky-600" aria-hidden />
  }
  if (state === 'failed') {
    return <XCircle className="size-4 text-destructive" aria-hidden />
  }
  if (state === 'review') {
    return <UserCheck className="size-4 text-amber-600" aria-hidden />
  }
  return <Circle className="size-4 text-muted-foreground/50" aria-hidden />
}

/** One readable view of a workshop run: where it is, what it waits for, and why it stopped. */
export function WorkshopRunStatus({
  view,
  onReview,
  onRestart
}: {
  view: WorkshopRunView
  onReview?: () => void
  onRestart?: () => void
}): React.JSX.Element {
  const failedStage = view.stages.find((stage) => stage.id === view.failure?.stageId)
  const hint =
    view.phase === 'running' ||
    view.phase === 'awaitingReview' ||
    view.phase === 'succeeded' ||
    view.phase === 'canceled' ||
    view.phase === 'unknown'
      ? copy(`hint.${view.phase}`)
      : null
  return (
    <div className="space-y-3" data-workshop-run-status>
      <div className="space-y-1">
        <p role="status" className="flex items-center gap-2 font-medium">
          <span className={cn('size-2 rounded-full', PHASE_TONE[view.phase])} aria-hidden />
          {copy(`phase.${view.phase}`)}
        </p>
        {hint && <p className="text-muted-foreground">{hint}</p>}
      </div>
      {view.phase === 'awaitingReview' && (
        <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
          {view.reviewPrompt && (
            <p className="whitespace-pre-wrap text-foreground">
              {view.reviewPrompt.split('\n')[0]}
            </p>
          )}
          {onReview && (
            <Button size="sm" onClick={onReview}>
              {copy('action.review')}
            </Button>
          )}
        </div>
      )}
      {view.phase === 'failed' && (
        <div
          role="alert"
          className="space-y-2 rounded-md border border-destructive/40 bg-destructive/10 p-3"
        >
          {failedStage && (
            <p className="font-medium">{copy('failure.stage', { stage: failedStage.title })}</p>
          )}
          <p>{workshopRunFailureCopy(view.failure?.errorCode)}</p>
          {onRestart && (
            <Button size="sm" variant="outline" onClick={onRestart}>
              {copy('action.restart')}
            </Button>
          )}
        </div>
      )}
      {view.stages.length > 0 && (
        <ol className="space-y-1">
          {view.stages.map((stage) => (
            <li key={stage.id}>
              <div
                className={cn(
                  'flex items-center gap-2 rounded px-2 py-1',
                  stage.state === 'running' && 'bg-sky-500/10',
                  stage.state === 'failed' && 'bg-destructive/10'
                )}
              >
                <StageIcon state={stage.state} />
                <span className={cn(stage.state === 'pending' && 'text-muted-foreground')}>
                  {stage.title}
                </span>
                <span className="ml-auto text-xs text-muted-foreground">
                  {copy(`stage.${stage.state === 'review' ? 'running' : stage.state}`)}
                </span>
              </div>
              {stage.review && (
                <div
                  className={cn(
                    'ml-6 flex items-center gap-2 rounded px-2 py-1 text-xs',
                    stage.review.state === 'awaiting' && 'bg-amber-500/10 font-medium'
                  )}
                >
                  <StageIcon
                    state={
                      stage.review.state === 'done'
                        ? 'done'
                        : stage.review.state === 'awaiting'
                          ? 'review'
                          : 'pending'
                    }
                  />
                  <span>{stage.review.prompt}</span>
                  <span className="ml-auto text-muted-foreground">
                    {copy(`review.${stage.review.state}`)}
                  </span>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
