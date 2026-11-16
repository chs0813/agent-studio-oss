import { useState } from 'react'
import { N8nReviewTaskPanel } from '../workflow-n8n/N8nReviewTaskPanel'
import { openN8nReviewTaskExecution } from '../workflow-n8n/n8n-review-task-navigation'
import { openN8nEditor } from '../workflow-n8n/n8n-editor-navigation'
import { translateFactory } from '@/i18n/factory-copy'
import type { N8nEngineApi } from '../../../../shared/workflow-n8n-engine-types'
import type { N8nReviewTaskDraft } from '../../../../shared/workflow-n8n-review-task'

export function WorkshopReviewTask({
  draft,
  api = window.api?.n8nEngine
}: {
  draft: N8nReviewTaskDraft | null
  api?: Pick<N8nEngineApi, 'getStatus' | 'reviewTasks'>
}): React.JSX.Element {
  const [navigationFailed, setNavigationFailed] = useState(false)
  if (!draft || !api?.reviewTasks) {
    return (
      <p role="alert" className="px-5 py-2 text-sm text-muted-foreground">
        {translateFactory(draft ? 'reviewUnavailable' : 'reviewInputTooLong')}
      </p>
    )
  }
  return (
    <section className="border-t border-border" aria-label={translateFactory('reviewTitle')}>
      <p className="px-5 py-2 text-sm text-muted-foreground">
        {translateFactory('reviewDescription')}
      </p>
      <N8nReviewTaskPanel
        api={api.reviewTasks}
        draft={draft}
        openExecution={(task) => {
          void openN8nReviewTaskExecution(api, task, openN8nEditor).then((opened) =>
            setNavigationFailed(!opened)
          )
        }}
      />
      {navigationFailed && (
        <p role="alert" className="px-5 py-2 text-sm text-destructive">
          {translateFactory('reviewOpenError')}
        </p>
      )}
    </section>
  )
}
