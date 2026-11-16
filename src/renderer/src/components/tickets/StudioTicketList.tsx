import { WorkflowTicketRunLink } from '../workflow/WorkflowTicketRunLink'
import { translate } from '@/i18n/i18n'
import { ExternalTaskSourcePanel } from '../external-task-tickets/ExternalTaskSourcePanel'
import { useCallback, useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { TicketReviewControls } from './TicketReviewControls'
import { ticketCopy as copy } from '@/i18n/studio-ticket-copy'
import type { TicketStatus } from '../../../../shared/studio-ticket'
import type { StudioTicketListItem } from '../../../../shared/studio-ticket-dispatch-issue'
import type { N8nReviewTaskView } from '../../../../shared/workflow-n8n-review-task'
import {
  focusPendingElement,
  setPendingRoomFocus,
  usePendingRoomFocus
} from '../studio-ops/studio-pending-room-focus'

/** What needs the operator comes first; finished work sinks to the bottom. */
const ORDER: Record<TicketStatus, number> = {
  escalated: 0,
  delivered: 1,
  open: 2,
  waiting: 3,
  accepted: 4
}

const TONE: Record<TicketStatus, 'default' | 'secondary' | 'outline' | 'destructive'> = {
  escalated: 'destructive',
  delivered: 'default',
  open: 'secondary',
  waiting: 'outline',
  accepted: 'outline'
}

function taskState(task: N8nReviewTaskView | undefined): string {
  return task?.contractStatus ?? task?.runStatus ?? task?.intentStatus ?? '…'
}

/**
 * Department tickets as a list: in a Room, the ones it handles or asked for; in a private chat,
 * the ones that Agent leads or requested. Each opens to its goal, acceptance criteria, delivery
 * report and the member tasks behind it; the operator can accept or return what is waiting.
 */
export function StudioTicketList({
  roomId,
  agentId,
  requestedTicketId,
  refreshKey,
  agentName
}: {
  roomId?: string
  requestedTicketId?: string
  agentId?: string
  /** Changes whenever the surrounding conversation moves, so the list reloads with it. */
  refreshKey?: unknown
  agentName: (agentId: string) => string
}): React.JSX.Element {
  const [tickets, setTickets] = useState<StudioTicketListItem[] | null>(null)
  const [tasks, setTasks] = useState<ReadonlyMap<string, N8nReviewTaskView>>(new Map())
  const [expanded, setExpanded] = useState<string | null>(null)
  const [error, setError] = useState('')
  const pendingFocus = usePendingRoomFocus()
  useEffect(() => {
    const target = pendingFocus?.target
    if (
      target?.kind !== 'ticket' ||
      (target.roomId ?? undefined) !== roomId ||
      !tickets?.some((ticket) => ticket.ticketId === target.ticketId)
    ) {
      return
    }
    setExpanded(target.ticketId)
    focusPendingElement(document.getElementById(`studio-ticket-${target.ticketId}`))
    setPendingRoomFocus(null)
  }, [pendingFocus, roomId, tickets])

  const load = useCallback(async () => {
    setError('')
    const all = await window.api.roomV2.listTickets(roomId)
    const mine = agentId
      ? all.filter(
          (ticket) =>
            ticket.dispatch?.leadAgentId === agentId ||
            (ticket.requester.kind === 'agent' && ticket.requester.agentId === agentId)
        )
      : all
    const scoped = requestedTicketId
      ? mine.filter((ticket) => ticket.ticketId === requestedTicketId)
      : mine
    setTickets(scoped.toSorted((a, b) => ORDER[a.status] - ORDER[b.status]))
    if (scoped.some((ticket) => ticket.taskContractIds.length)) {
      const views = (await window.api.n8nEngine?.reviewTasks?.list()) ?? []
      setTasks(new Map(views.map((view) => [view.contractId, view])))
    }
  }, [roomId, agentId, requestedTicketId])

  useEffect(() => {
    let active = true
    load().catch((cause: unknown) => {
      if (active) {
        setTickets([])
        setError(cause instanceof Error ? cause.message : String(cause))
      }
    })
    return () => {
      active = false
    }
  }, [load, refreshKey])

  if (tickets === null) {
    return <p className="text-xs text-muted-foreground">…</p>
  }
  if (tickets.length === 0) {
    return (
      <p role={requestedTicketId ? 'alert' : undefined} className="text-xs text-muted-foreground">
        {requestedTicketId ? (
          error ? (
            <>
              {translate(
                'agentStudio.cockpitOperations.ticketReadFailed',
                'The original work order could not be read.'
              )}{' '}
              {error}
            </>
          ) : (
            translate(
              'agentStudio.cockpitOperations.ticketNotFound',
              'The original work order was not found in this scope.'
            )
          )
        ) : (
          copy('empty')
        )}
      </p>
    )
  }
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)] gap-2" data-studio-tickets>
      {tickets.map((ticket) => {
        const open = expanded === ticket.ticketId
        const decidable = ticket.status === 'delivered' || ticket.status === 'escalated'
        return (
          <li
            key={ticket.ticketId}
            id={`studio-ticket-${ticket.ticketId}`}
            tabIndex={-1}
            className="rounded-md border border-border"
            data-studio-ticket={ticket.status}
          >
            <button
              type="button"
              aria-expanded={open}
              className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left"
              onClick={() => setExpanded(open ? null : ticket.ticketId)}
            >
              <span className="min-w-0">
                <span className="line-clamp-2 break-words text-sm font-medium" title={ticket.title}>
                  {ticket.title}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {ticket.dispatch
                    ? copy(ticket.leadChanged ? 'fromFormer' : 'from', {
                        department: ticket.department,
                        lead: agentName(ticket.dispatch.leadAgentId)
                      })
                    : ticket.department}
                </span>
              </span>
              <span className="flex max-w-[55%] shrink-0 flex-col items-end gap-1">
                <Badge variant={TONE[ticket.status]}>{copy(ticket.status)}</Badge>
                {ticket.dispatchIssue ? (
                  <Badge
                    variant={ticket.dispatchIssue === 'held' ? 'outline' : 'destructive'}
                    className="h-auto max-w-full shrink whitespace-normal rounded-md text-right leading-tight"
                  >
                    {copy(`dispatch_${ticket.dispatchIssue}`)}
                  </Badge>
                ) : null}
              </span>
            </button>
            {open ? (
              <div className="grid gap-2 border-t border-border px-3 py-2 text-xs">
                {ticket.waitingReason ? (
                  <p className="text-muted-foreground">{copy(ticket.waitingReason)}</p>
                ) : null}
                <Field label={copy('goal')} value={ticket.goal} />
                <Field label={copy('acceptance')} value={ticket.acceptance} />
                <WorkflowTicketRunLink ticket={ticket} />
                {ticket.report ? <Field label={copy('report')} value={ticket.report} /> : null}
                {ticket.source.kind === 'external_issue' ? (
                  <ExternalTaskSourcePanel key={ticket.ticketId} ticket={ticket} />
                ) : null}
                {ticket.returns && ticket.reviewNote ? (
                  <p className="text-muted-foreground">
                    {copy('returned', { count: ticket.returns, note: ticket.reviewNote })}
                  </p>
                ) : null}
                {ticket.taskContractIds.length ? (
                  <div className="grid gap-1">
                    <span className="font-medium">{copy('tasks')}</span>
                    {ticket.taskContractIds.map((contractId) => {
                      const task = tasks.get(contractId)
                      return (
                        <span
                          key={contractId}
                          className="flex justify-between gap-2 text-muted-foreground"
                        >
                          <span className="truncate">
                            {task
                              ? `${task.title} · ${agentName(task.executorAgentId)}`
                              : contractId}
                          </span>
                          <span className="shrink-0">{taskState(task)}</span>
                        </span>
                      )
                    })}
                  </div>
                ) : null}
                {decidable ? (
                  <TicketReviewControls ticketId={ticket.ticketId} onReviewed={load} />
                ) : null}
                {error && open ? (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                ) : null}
              </div>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

function Field({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <div className="grid gap-0.5">
      <span className="font-medium">{label}</span>
      {/* Long reports scroll inside a bounded box so the review buttons stay in reach. */}
      <span
        tabIndex={0}
        className="max-h-40 overflow-y-auto scrollbar-sleek whitespace-pre-line break-words pr-1 text-muted-foreground"
      >
        {value}
      </span>
    </div>
  )
}
