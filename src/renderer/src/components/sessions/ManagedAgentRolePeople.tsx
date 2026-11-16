import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { structureCopy as copy, structureFailure } from '@/i18n/managed-agent-structure-copy'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite,
  ManagedAgentRole
} from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { ManagedAgentDirectoryCreation } from './ManagedAgentDirectoryCreation'
import { findRoleTemplate } from '../../../../shared/role-library'

const selectClass = 'h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm'

/** Group-scope appointees of a position; project appointments stay in the directory. */
function groupSeats(snapshot: ManagedAgentDirectorySnapshot, roleId: string): string[] {
  return snapshot.profiles
    .filter((profile) =>
      profile.assignments.some(
        (assignment) => assignment.projectId === null && assignment.roleIds.includes(roleId)
      )
    )
    .map((profile) => profile.agentId)
}

/** The library role an Agent works under, if it has one. */
function seatRoleName(snapshot: ManagedAgentDirectorySnapshot, agentId: string) {
  const pinned = snapshot.profiles.find((profile) => profile.agentId === agentId)?.roleTemplate
  return pinned
    ? findRoleTemplate(pinned.templateId, pinned.version, snapshot.roleTemplates)?.name
    : undefined
}

export function ManagedAgentRolePeople({
  snapshot,
  agents,
  role,
  disabled,
  onSave,
  onOpenAgent,
  creation
}: {
  snapshot: ManagedAgentDirectorySnapshot
  agents: readonly ManagedAgentInstance[]
  role: ManagedAgentRole
  disabled: boolean
  onSave: (write: ManagedAgentStructureWrite) => Promise<unknown>
  onOpenAgent?: (agentId: string) => void
  creation?: {
    onInstancesChanged: (agents: ManagedAgentInstance[]) => void
    reload: () => Promise<ManagedAgentDirectorySnapshot | null>
  }
}) {
  const [pick, setPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const writeSeats = async (
    base: ManagedAgentDirectorySnapshot,
    roleId: string,
    agentIds: string[],
    lead: string | null
  ) => {
    setBusy(true)
    setError('')
    try {
      await onSave({
        expectedRevision: base.revision,
        organizationUnits: base.organizationUnits ?? [],
        roles: base.roles.map((entry) =>
          entry.id === roleId ? { ...entry, primaryAgentId: lead } : entry
        ),
        structurePositions: base.structurePositions ?? [],
        appointments: [{ roleId, projectId: null, agentIds }]
      })
      setPick('')
    } catch (cause) {
      setError(structureFailure(cause))
    } finally {
      setBusy(false)
    }
  }

  const seats = groupSeats(snapshot, role.id)
  const ordered = role.primaryAgentId
    ? [role.primaryAgentId, ...seats.filter((id) => id !== role.primaryAgentId)]
    : seats
  const free = agents.filter((agent) => !seats.includes(agent.id) && !agent.disabled)
  const locked = disabled || busy
  return (
    <>
      <section className="flex flex-col gap-2" data-structure-seat-list>
        <p className="text-sm font-medium">
          {copy('seats')} ({ordered.length})
        </p>
        {ordered.length === 0 && <p className="text-sm text-muted-foreground">{copy('noSeats')}</p>}
        {ordered.map((agentId) => {
          const agent = byId.get(agentId)
          const lead = agentId === role.primaryAgentId
          const groupSeat = seats.includes(agentId)
          return (
            <div
              key={agentId}
              className="flex items-center gap-2 rounded-md border border-border px-3 py-2"
              data-structure-seat={agentId}
            >
              <button
                type="button"
                className="min-w-0 flex-1 rounded-sm text-left hover:underline disabled:no-underline"
                disabled={!onOpenAgent}
                title={copy('openProfile')}
                onClick={() => onOpenAgent?.(agentId)}
              >
                <span className="block truncate text-sm font-medium">
                  {agent?.displayName ?? agentId}
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {[agent?.system, seatRoleName(snapshot, agentId)].filter(Boolean).join(' · ')}
                </span>
              </button>
              {lead ? (
                <span className="shrink-0 rounded-full bg-foreground px-2 py-0.5 text-[11px] text-background">
                  {copy('lead')}
                </span>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={locked}
                  onClick={() => void writeSeats(snapshot, role.id, seats, agentId)}
                >
                  {copy('makeLead')}
                </Button>
              )}
              {groupSeat && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={locked}
                  aria-label={`${copy('removeSeat')} ${agent?.displayName ?? agentId}`}
                  onClick={() =>
                    void writeSeats(
                      snapshot,
                      role.id,
                      seats.filter((id) => id !== agentId),
                      lead ? null : (role.primaryAgentId ?? null)
                    )
                  }
                >
                  {copy('removeSeat')}
                </Button>
              )}
            </div>
          )
        })}
        <div className="flex gap-2">
          <select
            aria-label={copy('addExisting')}
            className={selectClass}
            value={pick}
            disabled={locked || free.length === 0}
            onChange={(event) => setPick(event.target.value)}
          >
            <option value="">{copy('addExisting')}</option>
            {free.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.displayName} · {agent.system}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="sm"
            disabled={locked || !pick}
            onClick={() =>
              void writeSeats(
                snapshot,
                role.id,
                [...seats, pick],
                role.primaryAgentId ?? (seats.length === 0 ? pick : null)
              )
            }
          >
            {copy('save')}
          </Button>
        </div>
        {creation && (
          <ManagedAgentDirectoryCreation
            defaultSystem="codex"
            disabled={locked}
            presetPostId={role.id}
            onInstancesChanged={creation.onInstancesChanged}
            onCreated={() => void creation.reload()}
          />
        )}
      </section>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </>
  )
}
