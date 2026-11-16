import { useEffect, useState } from 'react'
import type { WorkflowExecutionDetail } from '../../../../shared/agent-studio/workflow-execution-detail'

/** Reads the run-detail projection without making the page own another status store. */
export function useWorkflowExecutionDetail(
  workflowRunId: string | null,
  updatedAt?: string
): WorkflowExecutionDetail | null {
  const [detail, setDetail] = useState<WorkflowExecutionDetail | null>(null)

  useEffect(() => {
    const getDetail = window.api?.workflow?.getDetail
    if (!workflowRunId || typeof getDetail !== 'function') {
      setDetail(null)
      return
    }
    let active = true
    void getDetail(workflowRunId)
      .then((nextDetail) => {
        if (active) {
          setDetail(nextDetail)
        }
      })
      .catch(() => {
        if (active) {
          setDetail(null)
        }
      })
    return () => {
      active = false
    }
  }, [workflowRunId, updatedAt])

  return detail
}
