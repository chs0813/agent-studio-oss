import { translate } from '@/i18n/i18n'
import type {
  PRCheckAnnotation,
  PRCheckDetail,
  PRCheckJob
} from '../../../../shared/github/check-types'

export type CheckStatusLike = {
  status?: string | null
  conclusion?: string | null
}

export function getCheckStatusLabel(check: CheckStatusLike): string {
  const conclusion = check.conclusion ?? (check.status === 'completed' ? 'neutral' : 'pending')
  switch (conclusion) {
    case 'success':
      return translate('auto.components.editor.CheckRunDetailsPanel.8f2d0f5a91', 'Passed')
    case 'failure':
    case 'failed':
    case 'stale':
    case 'startup_failure':
      return translate('auto.components.editor.CheckRunDetailsPanel.4c8e1b2d73', 'Failed')
    case 'cancelled':
      return translate('auto.components.editor.CheckRunDetailsPanel.91a4c7e2b0', 'Cancelled')
    case 'timed_out':
      return translate('auto.components.editor.CheckRunDetailsPanel.2f6d8a1c45', 'Timed out')
    case 'action_required':
      return translate(
        'auto.components.editor.CheckRunDetailsPanel.actionRequired',
        'Action required'
      )
    case 'neutral':
      return translate('auto.components.editor.CheckRunDetailsPanel.5a1c8e3d67', 'Neutral')
    case 'skipped':
      return translate('auto.components.editor.CheckRunDetailsPanel.7b3e9d4f12', 'Skipped')
  }
  if (check.status === 'queued') {
    return translate('auto.components.right.sidebar.checks.panel.content.b4e8a1c902', 'Queued')
  }
  if (check.status === 'in_progress') {
    return translate('components.native-chat.execution.inProgress', 'In progress')
  }
  return translate('auto.components.editor.CheckRunDetailsPanel.3d9f2b8e14', 'Pending')
}

export function getCheckDetailsKey(check: PRCheckDetail): string {
  return String(check.checkRunId ?? check.workflowRunId ?? check.url ?? check.name)
}

// Why: check annotations carry no id, so identify them by the fields that make one distinct.
function getCheckAnnotationKey(annotation: PRCheckAnnotation): string {
  return [
    annotation.path ?? '',
    annotation.startLine ?? '',
    annotation.endLine ?? '',
    annotation.annotationLevel ?? '',
    annotation.title ?? '',
    annotation.message
  ].join('\0')
}

// Why: a check run can repeat a job name (matrix reruns) and omit the id, so fall back to the
// fields that separate two same-named jobs.
function getCheckJobKey(job: PRCheckJob): string {
  return job.id !== null
    ? String(job.id)
    : [job.name, job.url ?? '', job.startedAt ?? '', job.completedAt ?? ''].join('\0')
}

// Why: identical twins are indistinguishable, so suffix repeats to keep list keys unique.
function withUniqueKeys<T>(items: T[], getKey: (item: T) => string): { key: string; item: T }[] {
  const seen = new Map<string, number>()
  return items.map((item) => {
    const base = getKey(item)
    const repeat = seen.get(base) ?? 0
    seen.set(base, repeat + 1)
    return { key: repeat === 0 ? base : `${base}#${repeat}`, item }
  })
}

export function getKeyedCheckAnnotations(
  annotations: PRCheckAnnotation[]
): { key: string; item: PRCheckAnnotation }[] {
  return withUniqueKeys(annotations, getCheckAnnotationKey)
}

export function getKeyedCheckJobs(jobs: PRCheckJob[]): { key: string; item: PRCheckJob }[] {
  return withUniqueKeys(jobs, getCheckJobKey)
}

export function formatCheckTimestamp(input: string | null | undefined): string | null {
  if (!input) {
    return null
  }
  const date = new Date(input)
  if (Number.isNaN(date.getTime())) {
    return null
  }
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  })
}
