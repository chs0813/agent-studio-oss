import {
  isN8nNativeTaskUnverifiable,
  n8nNativeTaskControls,
  type N8nExecutionControls,
  type N8nNativeTaskControl
} from '../../../../shared/workflow-n8n-execution-controls'

export type WorkshopRunStageInput = {
  id: string
  title: string
  approvalAfter?: { id: string; prompt: string }
}

export type WorkshopRunPhase =
  | 'starting'
  | 'running'
  | 'awaitingReview'
  | 'succeeded'
  | 'failed'
  | 'canceled'
  | 'unknown'

export type WorkshopRunStageState = 'pending' | 'running' | 'done' | 'failed' | 'review'

export type WorkshopRunStage = {
  id: string
  title: string
  state: WorkshopRunStageState
  /** Human review that follows this stage, when the pipeline has one. */
  review?: { prompt: string; state: 'pending' | 'awaiting' | 'done' }
}

export type WorkshopRunView = {
  phase: WorkshopRunPhase
  stages: WorkshopRunStage[]
  /** Stage that failed and the queue error code, when a native task failed. */
  failure?: { stageId?: string; errorCode?: string }
  reviewPrompt?: string
}

type KnownTask = Extract<N8nNativeTaskControl, { state: 'known' }>
const LIVE = new Set(['queued', 'dispatching', 'submitted', 'working'])

function taskStageState(task: N8nNativeTaskControl | undefined): WorkshopRunStageState {
  if (!task || task.state === 'none') {
    return 'pending'
  }
  if (task.state === 'unverifiable') {
    return 'running'
  }
  if (task.status === 'completed') {
    return 'done'
  }
  return ['failed', 'cancelled', 'interrupted'].includes(task.status) ? 'failed' : 'running'
}

/** Derives a plain stage timeline from the saved execution's actual controls. */
export function deriveWorkshopRunView(
  controls: N8nExecutionControls | null,
  stages: readonly WorkshopRunStageInput[]
): WorkshopRunView {
  if (!controls) {
    return {
      phase: 'starting',
      stages: stages.map((stage) => ({
        id: stage.id,
        title: stage.title,
        state: 'pending',
        ...(stage.approvalAfter
          ? { review: { prompt: stage.approvalAfter.prompt, state: 'pending' as const } }
          : {})
      }))
    }
  }
  const tasks = new Map<string, N8nNativeTaskControl>()
  for (const entry of controls.nativeTasks ?? []) {
    tasks.set(entry.nodeId, entry.task)
  }
  const reviewIndex = controls.businessApproval
    ? stages.findIndex(
        (stage) =>
          stage.approvalAfter &&
          (controls.businessApprovalPrompt ?? '').includes(stage.approvalAfter.prompt)
      )
    : -1
  const view: WorkshopRunStage[] = stages.map((stage, index) => {
    const state = index <= reviewIndex ? 'done' : taskStageState(tasks.get(stage.id))
    return {
      id: stage.id,
      title: stage.title,
      state,
      ...(stage.approvalAfter
        ? {
            review: {
              prompt: stage.approvalAfter.prompt,
              state: index === reviewIndex ? 'awaiting' : index < reviewIndex ? 'done' : 'pending'
            }
          }
        : {})
    }
  })
  // Stages run in order: anything before a stage that started has finished.
  const lastStarted = view.findLastIndex((stage) => stage.state !== 'pending')
  for (let index = 0; index < lastStarted; index++) {
    if (view[index]!.state === 'pending') {
      view[index]!.state = 'done'
    }
    const review = view[index]!.review
    if (review?.state === 'pending') {
      review.state = 'done'
    }
  }
  const failedStage = view.find((stage) => stage.state === 'failed')
  // A failed task outside the known outline still explains the stop.
  const failedTask =
    (failedStage ? tasks.get(failedStage.id) : undefined) ??
    [...tasks.values()].find(
      (task) =>
        task.state === 'known' && ['failed', 'cancelled', 'interrupted'].includes(task.status)
    )
  const status = controls.execution.status
  const known = [...tasks.values()].filter((task): task is KnownTask => task.state === 'known')
  // Why: an execution whose native task cannot be verified must never read as completed.
  const unverifiable = n8nNativeTaskControls(controls).some(isN8nNativeTaskUnverifiable)
  const phase: WorkshopRunPhase = unverifiable
    ? 'unknown'
    : reviewIndex >= 0 || (controls.businessApproval && status === 'waiting')
      ? 'awaitingReview'
      : status === 'success'
        ? 'succeeded'
        : status === 'canceled'
          ? 'canceled'
          : status === 'error' || status === 'crashed' || failedStage
            ? 'failed'
            : known.some((task) => LIVE.has(task.status)) ||
                status === 'running' ||
                status === 'waiting' ||
                status === 'new'
              ? 'running'
              : 'unknown'
  if (phase === 'succeeded') {
    for (const stage of view) {
      stage.state = 'done'
      if (stage.review) {
        stage.review.state = 'done'
      }
    }
  }
  return {
    phase,
    stages: view,
    ...(phase === 'failed'
      ? {
          failure: {
            ...(failedStage ? { stageId: failedStage.id } : {}),
            ...(failedTask?.state === 'known' && failedTask.errorCode
              ? { errorCode: failedTask.errorCode }
              : {})
          }
        }
      : {}),
    ...(phase === 'awaitingReview' && controls.businessApprovalPrompt
      ? { reviewPrompt: controls.businessApprovalPrompt }
      : {})
  }
}
