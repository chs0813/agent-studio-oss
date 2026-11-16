import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { structureCopy as copy } from '@/i18n/managed-agent-structure-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { AGENT_SESSION_SYSTEM_LABELS } from './agent-session-systems'
import { placeInDepartment } from './managed-agent-department-placement'
import { unplacedAgents } from './managed-agent-structure-graph'

/**
 * The org chart's Unassigned list: every Agent with no seat, each with the one choice it needs —
 * which department. Its post and reporting line follow from that, as when creating an Agent.
 */
export function ManagedAgentUnplacedPanel({
  snapshot,
  agents,
  disabled,
  onPlaced
}: {
  snapshot: ManagedAgentDirectorySnapshot
  agents: readonly ManagedAgentInstance[]
  disabled: boolean
  onPlaced: () => Promise<unknown>
}): React.JSX.Element {
  const departments = (snapshot.organizationUnits ?? []).filter((unit) => unit.kind !== 'group')
  const [choice, setChoice] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const place = async (agentId: string) => {
    const unitId = choice[agentId] ?? departments[0]?.id
    const saveProfile = window.api.managedAgents.saveProfile
    if (!unitId || !saveProfile) {
      return
    }
    setBusy(agentId)
    setError('')
    try {
      const placed = await placeInDepartment({ kind: 'existing', unitId }, '')
      if (!placed) {
        return
      }
      const previous = placed.snapshot.profiles.find((profile) => profile.agentId === agentId)
      await saveProfile({
        agentId,
        expectedRevision: previous?.revision ?? 0,
        assignments: [
          { projectId: null, roleIds: [placed.postId], responsibilities: '' },
          ...(previous?.assignments ?? [])
        ]
      })
      window.dispatchEvent(new Event('orca-managed-agent-directory-changed'))
      await onPlaced()
    } catch {
      setError(copy('placeFailed'))
    } finally {
      setBusy(null)
    }
  }
  const unplaced = unplacedAgents(snapshot, agents)
  return (
    <aside
      className="scrollbar-sleek grid w-80 shrink-0 content-start gap-3 overflow-y-auto border-l border-border p-4"
      data-structure-unplaced-panel
    >
      <div className="grid gap-1">
        <h3 className="text-sm font-semibold">{copy('unplaced')}</h3>
        <p className="text-xs text-muted-foreground">{copy('unplacedHint')}</p>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {unplaced.map((agent) => (
        <div
          key={agent.id}
          className="grid gap-2 rounded-md border border-border p-2"
          data-unplaced-agent={agent.id}
        >
          <p className="truncate text-sm font-medium" title={agent.displayName}>
            {agent.displayName}
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              {AGENT_SESSION_SYSTEM_LABELS[agent.system]}
            </span>
          </p>
          <div className="flex gap-2">
            <select
              aria-label={`${copy('placeIn')} · ${agent.displayName}`}
              className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm"
              value={choice[agent.id] ?? departments[0]?.id ?? ''}
              disabled={disabled || busy !== null || departments.length === 0}
              onChange={(event) => setChoice({ ...choice, [agent.id]: event.target.value })}
            >
              {departments.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || busy !== null || departments.length === 0}
              onClick={() => void place(agent.id)}
            >
              {copy('placeIn')}
            </Button>
          </div>
        </div>
      ))}
    </aside>
  )
}
