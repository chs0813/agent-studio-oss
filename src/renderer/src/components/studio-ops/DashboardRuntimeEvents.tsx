import { RuntimeEventOperationLinks } from './RuntimeEventOperationLinks'
import type { StudioDashboardWorkflow } from '../../../../shared/studio-dashboard-operations'
import type { StudioWorkflowNodeHistoryInput } from '../../../../shared/studio-workflow-node-history'
import { useEffect, useState } from 'react'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { translate } from '@/i18n/i18n'
import type { StudioRuntimeEvent } from '../../../../shared/studio-runtime-events'
import { useSelectedRuntimeEvent } from './runtime-event-navigation'

export function DashboardRuntimeEvents({
  events,
  alerts,
  workflows,
  onOpenNodeHistory
}: {
  events: readonly StudioRuntimeEvent[]
  alerts: readonly StudioRuntimeEvent[]
  workflows?: readonly StudioDashboardWorkflow[]
  onOpenNodeHistory?: (request: StudioWorkflowNodeHistoryInput) => void
}) {
  const [filter, setFilter] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [selectedEvent, setSelectedEvent] = useState<StudioRuntimeEvent | null>(null)
  const selected = useSelectedRuntimeEvent()
  useEffect(() => {
    let active = true
    if (selected) {
      setFilter('')
      void window.api.studioDashboard
        .getEvent(selected)
        .then((event) => {
          if (active) {
            setSelectedEvent(event)
          }
        })
        .catch(() => {
          if (active) {
            setFailed(true)
          }
        })
    }
    return () => {
      active = false
    }
  }, [selected])
  useEffect(() => {
    if (selectedEvent) {
      document
        .getElementById(`runtime-event-${selectedEvent.id}`)
        ?.scrollIntoView({ block: 'center' })
    }
  }, [selectedEvent])
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setFailed(false)
    try {
      await action()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const exportDay = async () => {
    const day = new Date().toISOString().slice(0, 10)
    const diagnostic = await window.api.studioDashboard.exportDiagnostics(day)
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(diagnostic, null, 2)], { type: 'application/json' })
    )
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `studio-diagnostics-${day}.json`
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const merged =
    selectedEvent && !events.some((event) => event.id === selectedEvent.id)
      ? [selectedEvent, ...events]
      : events
  const shown = merged.filter((event) =>
    [
      event.kind,
      event.state,
      event.reason,
      event.agentId,
      event.roomId,
      event.ticketId,
      event.level
    ].some((value) => value?.toLowerCase().includes(filter.toLowerCase()))
  )
  return (
    <section
      className="col-span-full min-w-0 space-y-3 rounded-lg border bg-background p-4"
      data-runtime-events
    >
      <h2 className="text-sm font-semibold">
        {translate('agentStudio.events.title', 'Runtime events')} · {events.length}
      </h2>
      {alerts.length > 0 && (
        <div className="space-y-1 rounded border border-amber-500/40 p-2" data-runtime-alerts>
          {alerts.map((event) => (
            <p key={event.id} className="text-sm">
              {event.reason === 'progress_unverifiable'
                ? translate(
                    'agentStudio.events.unverifiable',
                    'Long running; progress cannot be confirmed'
                  )
                : event.reason}{' '}
              · {event.agentId ?? event.ticketId}
            </p>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Input
          className="min-w-40 flex-1"
          aria-label={translate('agentStudio.events.filter', 'Filter recent events')}
          placeholder={translate('agentStudio.events.filter', 'Filter recent events')}
          value={filter}
          onChange={(event) => setFilter(event.currentTarget.value)}
        />
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void run(() => window.api.studioDashboard.runInspection())}
        >
          {translate('agentStudio.events.inspect', 'Run inspection')}
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void run(exportDay)}>
          {translate('agentStudio.events.export', 'Export today (UTC)')}
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {translate('agentStudio.events.failed', 'The operation could not be completed.')}
        </p>
      )}
      <ol className="max-h-96 space-y-2 overflow-auto scrollbar-sleek">
        {shown.map((event) => (
          <li
            key={event.id}
            id={`runtime-event-${event.id}`}
            data-runtime-event={event.id}
            className={`rounded border p-2 text-xs ${selected === event.id ? 'border-primary bg-muted' : ''}`}
          >
            <time dateTime={event.at}>{new Date(event.at).toLocaleString()}</time> · {event.kind} ·{' '}
            {event.state} · {event.level}
            <p className="break-words text-muted-foreground">
              {event.reason} {event.agentId} {event.roomId} {event.ticketId}
            </p>
            <RuntimeEventOperationLinks
              event={event}
              workflows={workflows}
              onOpenNodeHistory={onOpenNodeHistory}
            />
          </li>
        ))}
      </ol>
    </section>
  )
}
