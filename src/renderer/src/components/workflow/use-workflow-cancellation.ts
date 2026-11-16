import { useCallback, useState } from 'react'
import type { WorkflowRunRecord } from '../../../../shared/agent-studio/workflow-types'

type WorkflowCancellationHookInput = {
  selectedRun: WorkflowRunRecord | null
  load(): Promise<void>
}

export function useWorkflowCancellation({ selectedRun, load }: WorkflowCancellationHookInput) {
  const [cancellationPending, setCancellationPending] = useState(false)

  const cancelRun = useCallback(async (): Promise<string | null> => {
    if (!selectedRun || cancellationPending || !window.api?.workflow?.cancel) {
      return null
    }
    setCancellationPending(true)
    try {
      await window.api.workflow.cancel({
        workflowRunId: selectedRun.workflowRunId,
        actorId: 'studio:local-user'
      })
      await load()
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    } finally {
      setCancellationPending(false)
    }
  }, [cancellationPending, load, selectedRun])

  return { cancellationPending, cancelRun }
}
