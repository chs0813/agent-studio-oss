import { useRef, useState } from 'react'
import { useAppStore } from '@/store'
import type { StudioTicket } from '../../../../shared/studio-ticket'
import type {
  StudioExternalTaskImport,
  StudioExternalTaskItem
} from '../../../../shared/studio-external-task-ticket'
import type { TaskSourceContext } from '../../../../shared/task-source-context'
import { StudioExternalTaskImportSchema } from '../../../../shared/studio-external-task-ticket'
import { externalTaskSourceBlocker, externalTaskTicketKey } from './external-task-ticket-context'
export type ExternalTaskSelection = {
  sourceContext: TaskSourceContext
  item: StudioExternalTaskItem
}
export function useExternalTaskTicketImport(selection: ExternalTaskSelection) {
  const key = externalTaskTicketKey(selection)
  const draft = useAppStore((state) =>
    state.externalTaskTicketDrafts.find((entry) => entry.key === key)
  )
  const [ticket, setTicket] = useState<StudioTicket | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  async function submit(configuration: StudioExternalTaskImport): Promise<void> {
    if (inFlight.current) {
      return
    }
    const held = useAppStore.getState().externalTaskTicketDrafts.find((entry) => entry.key === key)
    const request = held?.request ?? configuration
    const blocker = externalTaskSourceBlocker(request.sourceContext)
    if (blocker) {
      setError(blocker)
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      StudioExternalTaskImportSchema.parse(request)
      if (externalTaskTicketKey(request) !== key) {
        throw new Error('source_context_changed')
      }
      useAppStore
        .getState()
        .rememberExternalTaskTicketDraft({ key, request, ticketId: held?.ticketId ?? null })
      const next = await window.api.roomV2.importExternalTaskTicket(request)
      useAppStore
        .getState()
        .rememberExternalTaskTicketDraft({ key, request, ticketId: next.ticketId })
      setTicket(next)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  return { draft, ticket, error, busy, submit }
}
