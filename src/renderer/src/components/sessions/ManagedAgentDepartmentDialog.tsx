import { useState } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { departmentCopy, departmentFailure } from '@/i18n/studio-department-copy'
import { structureCopy } from '@/i18n/managed-agent-structure-copy'
import { projectDepartmentCopy as copy } from '@/i18n/studio-project-department-copy'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import {
  AgentSettingsFields,
  saveAgentSettingsDrafts,
  useModelChoices,
  type AgentSettingsDraft
} from './AgentSettingsFields'
import { DepartmentRoutines } from './DepartmentRoutines'
import { ManagedAgentChiefSetup } from './ManagedAgentChiefSetup'
import { ManagedAgentDirectoryCreation } from './ManagedAgentDirectoryCreation'
import {
  departmentMembers,
  managerApproverOf,
  otherDepartmentsOf,
  type DepartmentMember,
  type ManagerApprover
} from './department-members'
import { defaultPostNames, saveDepartmentPlacement } from './department-placement-save'
import {
  createProjectDepartment,
  ProjectSourceField,
  type ProjectSource
} from './ProjectSourceField'

const selectClass = 'h-8 rounded-md border border-input bg-background px-2 text-xs'

/**
 * One place to configure a department: its people with their level, model, thinking and
 * permission, who approves the manager, and its group chat. Everything saves together.
 */
export function ManagedAgentDepartmentDialog({
  snapshot,
  agents,
  unitId,
  saveStructure,
  reload,
  onInstancesChanged,
  onClose
}: {
  snapshot: ManagedAgentDirectorySnapshot
  agents: readonly ManagedAgentInstance[]
  unitId: string
  saveStructure: (write: ManagedAgentStructureWrite) => Promise<ManagedAgentDirectorySnapshot>
  reload: () => Promise<ManagedAgentDirectorySnapshot | null>
  onInstancesChanged: (agents: ManagedAgentInstance[]) => void
  onClose: () => void
}): React.JSX.Element | null {
  const units = snapshot.organizationUnits ?? []
  const unit = units.find((entry) => entry.id === unitId)
  const [members, setMembers] = useState<DepartmentMember[]>(() =>
    departmentMembers(snapshot, unitId)
  )
  const [approver, setApprover] = useState<ManagerApprover>(() =>
    managerApproverOf(snapshot.approvalPolicy, unit?.leadRoleId ?? undefined)
  )
  const [drafts, setDrafts] = useState<Record<string, AgentSettingsDraft>>({})
  const [createRoom, setCreateRoom] = useState(false)
  const [source, setSource] = useState<ProjectSource | null>(null)
  const [seated] = useState(
    () => new Set(departmentMembers(snapshot, unitId).map((m) => m.agentId))
  )
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const choices = useModelChoices()
  if (!unit) {
    return null
  }
  const root = unit.kind === 'group' && unit.parentId === null
  const project = snapshot.projects.find((entry) => entry.id === unit.projectId)
  const byId = new Map(agents.map((agent) => [agent.id, agent]))
  const candidates = agents.filter(
    (agent) => !members.some((member) => member.agentId === agent.id)
  )
  const systems = [...new Set(candidates.map((agent) => agent.system))]
  const unitName = (id: string) => units.find((entry) => entry.id === id)?.name ?? ''
  // One Agent, one department: the picker says where an Agent sits now; saving moves it here.
  const placedLabel = (agentId: string, name: string) => {
    const now = otherDepartmentsOf(snapshot, agentId, unitId).map(unitName).join('、')
    return now ? `${name}（${now}）` : name
  }

  const save = async () => {
    setError('')
    setNote('')
    // A disabled Agent cannot lead: the group chat and dispatch skip it. Say so before saving.
    const idleManager = members
      .filter((member) => member.level === 'manager')
      .map((member) => byId.get(member.agentId))
      .find((agent) => agent?.disabled)
    if (idleManager) {
      setError(departmentCopy('leadDisabledNamed').replace('{{name}}', idleManager.displayName))
      return
    }
    setBusy(true)
    try {
      // Binding a project keeps the department and attaches the folder its members work in.
      let current = snapshot
      if (source && !unit.projectId && unit.parentId) {
        await createProjectDepartment(unit.parentId, unit.name, source)
        current = (await reload()) ?? snapshot
        setSource(null)
      }
      const bound = current.organizationUnits?.find((entry) => entry.id === unitId)
      const result = await saveDepartmentPlacement({
        snapshot: current,
        unitId,
        members,
        approver,
        createRoom,
        saveStructure,
        names: defaultPostNames(Boolean(bound?.projectId))
      })
      const failed = await saveAgentSettingsDrafts(
        drafts,
        Object.fromEntries(agents.map((agent) => [agent.id, agent.system]))
      )
      setDrafts({})
      await reload()
      setNote(result.bindFailed || failed ? copy('bindFailed') : copy('saved'))
    } catch (cause) {
      setError(departmentFailure(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        className="max-h-[85vh] overflow-y-auto scrollbar-sleek sm:max-w-3xl"
        data-department-dialog={unitId}
      >
        <DialogTitle>{unit.name}</DialogTitle>
        <DialogDescription>
          {project ? `${copy('project')}：${project.displayName}` : structureCopy(unit.kind)}
        </DialogDescription>
        {root ? (
          <ManagedAgentChiefSetup
            snapshot={snapshot}
            root={unit}
            agents={agents}
            disabled={busy}
            onChanged={reload}
          />
        ) : (
          <section className="grid gap-3">
            {project ? null : (
              <div className="grid gap-1">
                <ProjectSourceField
                  projects={snapshot.projects}
                  value={source}
                  disabled={busy}
                  onChange={(next) => setSource(next)}
                />
                {source ? null : (
                  <p className="text-xs text-muted-foreground">{copy('projectNone')}</p>
                )}
              </div>
            )}
            <h3 className="text-sm font-semibold">{copy('members')}</h3>
            {members.length === 0 ? (
              <p className="text-xs text-muted-foreground">{copy('empty')}</p>
            ) : null}
            {members.map((member) => {
              const agent = byId.get(member.agentId)
              const elsewhere = otherDepartmentsOf(snapshot, member.agentId, unitId)
                .map(unitName)
                .join('」「')
              return (
                <div
                  key={member.agentId}
                  className="grid grid-cols-[minmax(0,1fr)_5.5rem_minmax(0,1.6fr)_auto] items-center gap-2"
                  data-department-member={member.agentId}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm">{agent?.displayName ?? member.agentId}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {agent?.system}
                      {agent?.disabled ? (
                        <span className="text-destructive">
                          {` · ${structureCopy('agentDisabled')}`}
                        </span>
                      ) : null}
                      {elsewhere
                        ? ` · ${copy(seated.has(member.agentId) ? 'alsoIn' : 'movesFrom').replace('{{name}}', elsewhere)}`
                        : ''}
                    </p>
                  </div>
                  <select
                    aria-label={copy('level')}
                    className={selectClass}
                    value={member.level}
                    disabled={busy}
                    onChange={(event) =>
                      setMembers(
                        members.map((entry) =>
                          entry.agentId === member.agentId
                            ? {
                                ...entry,
                                level: event.target.value === 'manager' ? 'manager' : 'staff'
                              }
                            : entry
                        )
                      )
                    }
                  >
                    <option value="manager">{copy('manager')}</option>
                    <option value="staff">{copy('staff')}</option>
                  </select>
                  <AgentSettingsFields
                    agentId={member.agentId}
                    system={agent?.system ?? ''}
                    choices={choices}
                    draft={drafts[member.agentId] ?? {}}
                    disabled={busy}
                    onChange={(draft) => setDrafts({ ...drafts, [member.agentId]: draft })}
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={copy('remove')}
                    title={copy('remove')}
                    disabled={busy}
                    onClick={() =>
                      setMembers(members.filter((entry) => entry.agentId !== member.agentId))
                    }
                  >
                    <X className="size-4" />
                  </Button>
                </div>
              )
            })}
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label={copy('addExisting')}
                className={selectClass}
                value=""
                disabled={busy || !candidates.length}
                onChange={(event) => {
                  const agentId = event.target.value
                  if (agentId) {
                    setMembers([
                      ...members,
                      { agentId, level: members.length ? 'staff' : 'manager' }
                    ])
                  }
                }}
              >
                <option value="">{copy('addExisting')}</option>
                {systems.map((system) => (
                  <optgroup key={system} label={system}>
                    {candidates
                      .filter((agent) => agent.system === system)
                      .map((agent) => (
                        <option key={agent.id} value={agent.id}>
                          {placedLabel(agent.id, agent.displayName)}
                          {agent.disabled ? ` · ${structureCopy('agentDisabled')}` : ''}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
              {candidates.some((agent) => otherDepartmentsOf(snapshot, agent.id, unitId).length) ? (
                <span className="text-xs text-muted-foreground">{copy('moveHint')}</span>
              ) : null}
              <ManagedAgentDirectoryCreation
                defaultSystem="codex"
                disabled={busy}
                onInstancesChanged={onInstancesChanged}
                onCreated={(agent) => {
                  setMembers((previous) => [
                    ...previous,
                    { agentId: agent.id, level: previous.length ? 'staff' : 'manager' }
                  ])
                  void reload()
                }}
              />
            </div>
            <label className="grid gap-1 text-xs">
              <span>{copy('approver')}</span>
              <select
                aria-label={copy('approver')}
                className={`${selectClass} w-48`}
                value={approver}
                disabled={busy}
                onChange={(event) => {
                  const value = event.target.value
                  setApprover(value === 'chief' || value === 'user' ? value : 'superior')
                }}
              >
                <option value="superior">{copy('approverSuperior')}</option>
                <option value="chief">{copy('approverChief')}</option>
                <option value="user">{copy('approverUser')}</option>
              </select>
              <span className="text-muted-foreground">{copy('approverNote')}</span>
            </label>
            {unit.roomId ? (
              <p className="text-xs text-muted-foreground">{copy('roomReady')}</p>
            ) : (
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={createRoom}
                  disabled={busy}
                  onChange={(event) => setCreateRoom(event.target.checked)}
                />
                {copy('createRoom')}
              </label>
            )}
          </section>
        )}
        {!unit.parentId || unit.kind !== 'group' ? (
          <details className="rounded-md border border-border p-3">
            <summary className="cursor-pointer text-sm">{copy('routines')}</summary>
            <div className="mt-3">
              <DepartmentRoutines
                key={unit.id}
                snapshot={snapshot}
                unit={unit}
                disabled={busy}
                onSave={saveStructure}
              />
            </div>
          </details>
        ) : null}
        {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {structureCopy('cancel')}
          </Button>
          {!root ? (
            <Button disabled={busy} onClick={() => void save()}>
              {copy('save')}
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
