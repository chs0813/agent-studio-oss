import type { N8nBusinessDecision } from '../../../../shared/workflow-n8n-execution-controls'
import type {
  N8nEngineApi,
  N8nExecutionSummary
} from '../../../../shared/workflow-n8n-engine-types'
import type { N8nScopedExecutionApi } from '../../../../shared/workflow-n8n-execution-scope'

export type N8nExecutionSelection = {
  connectionId: string
  baseUrl: string
  run: N8nExecutionSummary
}

export function scopedN8nControlApi(api: N8nScopedExecutionApi, connectionId: string) {
  const scope = (executionId: string) => ({ connectionId, executionId })
  return {
    getExecutionControls: (id: string) => api.getControls(scope(id)),
    decideExecution: (
      id: string,
      decision: N8nBusinessDecision,
      approvalRef?: string,
      notes?: string
    ) =>
      api.decide({
        ...scope(id),
        decision,
        ...(approvalRef ? { approvalRef } : {}),
        ...(notes === undefined ? {} : { notes })
      }),
    cancelExecution: (id: string) => api.cancel(scope(id)),
    retryExecution: (id: string) => api.retry(scope(id))
  }
}

export async function openScopedN8nExecution(
  api: Pick<N8nEngineApi, 'getStatus'>,
  selection: N8nExecutionSelection,
  execution: N8nExecutionSummary,
  openEditor: (url: string) => Promise<boolean>
): Promise<boolean> {
  try {
    const status = await api.getStatus()
    if (status.settings?.connectionId !== selection.connectionId) {
      return false
    }
    return await openEditor(
      `${selection.baseUrl}/workflow/${encodeURIComponent(execution.workflowId)}/executions/${encodeURIComponent(execution.id)}`
    )
  } catch {
    return false
  }
}
