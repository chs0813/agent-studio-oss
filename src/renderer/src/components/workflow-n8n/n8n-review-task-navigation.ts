import type { N8nEngineApi } from '../../../../shared/workflow-n8n-engine-types'
import type { N8nReviewTaskView } from '../../../../shared/workflow-n8n-review-task'

export async function openN8nReviewTaskExecution(
  api: Pick<N8nEngineApi, 'getStatus'>,
  task: Pick<N8nReviewTaskView, 'workflowId' | 'executionId' | 'engineConnectionId'>,
  openEditor: (url: string) => Promise<boolean>
): Promise<boolean> {
  if (!task.workflowId || !task.executionId || !task.engineConnectionId) {
    return false
  }
  try {
    const status = await api.getStatus()
    if (!status.hasCredential || status.settings?.engineNamespace !== task.engineConnectionId) {
      return false
    }
    return await openEditor(
      `${status.settings.baseUrl}/workflow/${encodeURIComponent(task.workflowId)}/executions/${encodeURIComponent(task.executionId)}`
    )
  } catch {
    return false
  }
}
