import { useEffect, useState } from 'react'
import type { StudioTicket } from '../../../../shared/studio-ticket'
import type { WorkflowRunRecord } from '../../../../shared/agent-studio/workflow-types'
import { isWorkflowTicketRun } from '../../../../shared/agent-studio/studio-workflow-ticket-binding'

type Binding = {
  run: WorkflowRunRecord | null
  kind: 'legacy' | 'ticket' | 'unverified'
  ticket: StudioTicket | null
}
export function useWorkflowTicketBinding(run: WorkflowRunRecord | null): Binding {
  const [binding, setBinding] = useState<Binding | null>(null)
  useEffect(() => {
    if (!run || run.executionAuthority !== 'native_orchestration') {
      return
    }
    const get = window.api?.workflow?.getTicketV2
    if (!get) {
      return
    }
    let active = true
    let generation = 0
    async function read(): Promise<void> {
      if (!run || !get) {
        return
      }
      const request = ++generation
      try {
        const ticket = await get({ ticketId: run.correlationId })
        if (!active || request !== generation) {
          return
        }
        setBinding({
          run,
          kind: !ticket ? 'legacy' : isWorkflowTicketRun(ticket, run) ? 'ticket' : 'unverified',
          ticket
        })
      } catch {
        if (active && request === generation) {
          setBinding({ run, kind: 'unverified', ticket: null })
        }
      }
    }
    void read()
    const stop = window.api.workflow.onTicketChangedV2?.(() => {
      setBinding({ run, kind: 'unverified', ticket: null })
      void read()
    })
    return () => {
      active = false
      stop?.()
    }
  }, [run])
  if (!run || run.executionAuthority !== 'native_orchestration') {
    return { run, kind: 'legacy', ticket: null }
  }
  return binding?.run === run ? binding : { run, kind: 'unverified', ticket: null }
}
