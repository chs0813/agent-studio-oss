import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { routineCopy as copy } from '@/i18n/studio-routine-copy'
import { getUiWeekdayNames } from '@/i18n/weekday-names'
import { formatUiAutomationSchedule } from '../automations/automation-schedule-label'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import type { OrganizationUnit } from '../../../../shared/managed-agent-structure-types'
import { FUNCTION_ROUTINES } from '../../../../shared/studio-department-presets'
import type { RoutineReview, StudioRoutine } from '../../../../shared/studio-routine'

const selectClass = 'h-8 min-w-0 rounded-md border border-input bg-background px-2 text-xs'
type Draft = { title: string; goal: string; day: string; time: string; review: RoutineReview }
const emptyDraft: Draft = { title: '', goal: '', day: '1', time: '09:00', review: 'auto' }

/** day: 'daily', 'weekdays' or a weekday number (0 Sunday); time: HH:MM in local time. */
function cronOf(day: string, time: string): string {
  const [hour = 9, minute = 0] = time.split(':').map(Number)
  const days = day === 'daily' ? '*' : day === 'weekdays' ? '1-5' : day
  return `${minute} ${hour} * * ${days}`
}

/**
 * A department's routines beside the org chart: each one names what the manager does on a
 * schedule and whether its report is accepted automatically or waits for the operator.
 */
export function DepartmentRoutines({
  snapshot,
  unit,
  disabled,
  onSave
}: {
  snapshot: ManagedAgentDirectorySnapshot
  unit: OrganizationUnit
  disabled: boolean
  onSave: (write: ManagedAgentStructureWrite) => Promise<unknown>
}): React.JSX.Element {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const routines = unit.routines ?? []
  const suggested = (unit.function ? (FUNCTION_ROUTINES[unit.function] ?? []) : []).filter(
    (entry) => !routines.some((routine) => routine.title === entry.title)
  )
  const weekdays = getUiWeekdayNames()

  const write = async (next: StudioRoutine[]) => {
    setBusy(true)
    setError('')
    try {
      await onSave({
        expectedRevision: snapshot.revision,
        organizationUnits: (snapshot.organizationUnits ?? []).map((entry) =>
          entry.id === unit.id ? { ...entry, routines: next } : entry
        ),
        roles: snapshot.roles,
        structurePositions: snapshot.structurePositions ?? [],
        appointments: []
      })
      setDraft(null)
    } catch {
      setError(copy('failed'))
    } finally {
      setBusy(false)
    }
  }
  const change = (id: string, patch: Partial<StudioRoutine>) =>
    void write(routines.map((routine) => (routine.id === id ? { ...routine, ...patch } : routine)))
  const fresh = (entry: Pick<StudioRoutine, 'title' | 'goal' | 'schedule' | 'review'>) => ({
    ...entry,
    id: `${unit.id}-routine-${Date.now().toString(36)}-${entry.title.length}`,
    enabled: true,
    createdAt: Date.now()
  })
  const locked = disabled || busy

  return (
    <section className="grid gap-2 border-t border-border pt-3" data-department-routines>
      <p className="text-sm font-medium">{copy('heading')}</p>
      <p className="text-xs text-muted-foreground">{copy('intro')}</p>
      {routines.length === 0 ? (
        <p className="text-xs text-muted-foreground">{copy('empty')}</p>
      ) : null}
      {routines.map((routine) => (
        <div
          key={routine.id}
          className="grid gap-1.5 rounded-md border border-border p-2"
          data-department-routine={routine.id}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate text-sm">{routine.title}</span>
            <label className="flex shrink-0 items-center gap-1 text-xs">
              <input
                type="checkbox"
                checked={routine.enabled}
                disabled={locked}
                onChange={(event) => change(routine.id, { enabled: event.target.checked })}
              />
              {copy('enabled')}
            </label>
          </div>
          <span className="text-xs text-muted-foreground">
            {formatUiAutomationSchedule(routine.schedule)}
          </span>
          <div className="flex items-center gap-2">
            <select
              aria-label={copy('review')}
              className={`${selectClass} flex-1`}
              value={routine.review}
              disabled={locked}
              onChange={(event) =>
                change(routine.id, { review: event.target.value === 'manual' ? 'manual' : 'auto' })
              }
            >
              <option value="auto">{copy('auto')}</option>
              <option value="manual">{copy('manual')}</option>
            </select>
            <Button
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={() => void write(routines.filter((entry) => entry.id !== routine.id))}
            >
              {copy('remove')}
            </Button>
          </div>
        </div>
      ))}
      {draft ? (
        <div className="grid gap-2 rounded-md border border-border p-2">
          <Input
            aria-label={copy('name')}
            placeholder={copy('name')}
            value={draft.title}
            maxLength={200}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          />
          <Textarea
            aria-label={copy('goal')}
            placeholder={copy('goal')}
            value={draft.goal}
            rows={3}
            maxLength={4000}
            onChange={(event) => setDraft({ ...draft, goal: event.target.value })}
          />
          <div className="flex gap-2">
            <select
              aria-label={copy('when')}
              className={`${selectClass} flex-1`}
              value={draft.day}
              onChange={(event) => setDraft({ ...draft, day: event.target.value })}
            >
              <option value="daily">{copy('daily')}</option>
              <option value="weekdays">{copy('weekdays')}</option>
              {weekdays.map((name, index) => (
                <option key={name} value={String(index)}>
                  {name}
                </option>
              ))}
            </select>
            <Input
              aria-label={copy('time')}
              type="time"
              className="h-8 w-28 text-xs"
              value={draft.time}
              onChange={(event) => setDraft({ ...draft, time: event.target.value })}
            />
          </div>
          <select
            aria-label={copy('review')}
            className={selectClass}
            value={draft.review}
            onChange={(event) =>
              setDraft({ ...draft, review: event.target.value === 'manual' ? 'manual' : 'auto' })
            }
          >
            <option value="auto">{copy('auto')}</option>
            <option value="manual">{copy('manual')}</option>
          </select>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={locked || !draft.title.trim() || !draft.goal.trim() || !draft.time}
              onClick={() =>
                void write([
                  ...routines,
                  fresh({
                    title: draft.title.trim(),
                    goal: draft.goal.trim(),
                    schedule: cronOf(draft.day, draft.time),
                    review: draft.review
                  })
                ])
              }
            >
              {copy('save')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
              {copy('cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={locked}
            onClick={() => setDraft(emptyDraft)}
          >
            {copy('add')}
          </Button>
          {suggested.length ? (
            <Button
              size="sm"
              variant="outline"
              disabled={locked}
              data-department-routines-suggested
              onClick={() => void write([...routines, ...suggested.map(fresh)])}
            >
              {copy('suggested')}
            </Button>
          ) : null}
        </div>
      )}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
