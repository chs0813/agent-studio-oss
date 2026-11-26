import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { departmentFailure } from '@/i18n/studio-department-copy'
import { projectDepartmentCopy as copy } from '@/i18n/studio-project-department-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'
import {
  AgentSettingsFields,
  saveAgentSettingsDrafts,
  useModelChoices,
  type AgentSettingsDraft
} from '../sessions/AgentSettingsFields'
import {
  departmentMembers,
  departmentOf,
  managerApproverOf,
  type DepartmentLevel
} from '../sessions/department-members'
import { managedAgentRegistryFailure } from '../sessions/managed-agent-name-feedback'
import { defaultPostNames, saveDepartmentPlacement } from '../sessions/department-placement-save'
import { canRegisterChatAgent, ensureChatAgent } from './agent-chat-registration'

const selectClass = 'h-8 w-full rounded-md border border-input bg-background px-2 text-xs'

/** Moves the Agent out of `from` and seats it in `to` (either may be empty). */
async function place(
  agentId: string,
  from: string | null,
  to: string,
  level: DepartmentLevel
): Promise<void> {
  const api = window.api.managedAgents
  if (!api.saveStructure) {
    throw new Error('managed_agent_structure_unavailable')
  }
  const saveStructure = api.saveStructure
  let snapshot = await api.getDirectory()
  const save = async (unitId: string, keep: (agent: string) => boolean, add: boolean) => {
    const unit = snapshot.organizationUnits?.find((entry) => entry.id === unitId)
    const members = departmentMembers(snapshot, unitId).filter((member) => keep(member.agentId))
    await saveDepartmentPlacement({
      snapshot,
      unitId,
      members: add ? [...members, { agentId, level }] : members,
      approver: managerApproverOf(snapshot.approvalPolicy, unit?.leadRoleId ?? undefined),
      createRoom: false,
      saveStructure,
      names: defaultPostNames(Boolean(unit?.projectId))
    })
    snapshot = await api.getDirectory()
  }
  if (to) {
    // Seating it in the new department also takes it out of the old one.
    await save(to, (agent) => agent !== agentId, true)
  } else if (from) {
    await save(from, (agent) => agent !== agentId, false)
  }
}

/** The chat sidebar's placement; saving puts an unlisted chat into the 通讯录 first. */
export function AgentChatPlacement({
  tab,
  snapshot
}: {
  tab: TerminalTab
  snapshot: ManagedAgentDirectorySnapshot | null
}): React.JSX.Element | null {
  if (!canRegisterChatAgent(tab)) {
    return null
  }
  return (
    <AgentPlacement
      agentId={tab.managedAgentId}
      system={tab.launchAgent ?? ''}
      snapshot={snapshot}
      register={() => ensureChatAgent(tab)}
    />
  )
}

/**
 * Where an Agent works, the one place to set it (chat sidebar and 通讯录 alike): department (a
 * project department brings its project folder), level, and its own model, thinking and
 * permission.
 */
export function AgentPlacement({
  agentId,
  system,
  snapshot,
  register
}: {
  agentId: string | undefined
  system: string
  snapshot: ManagedAgentDirectorySnapshot | null
  register?: () => Promise<string>
}): React.JSX.Element | null {
  const current = snapshot && agentId ? departmentOf(snapshot, agentId) : null
  const [unitId, setUnitId] = useState<string | null>(null)
  const [level, setLevel] = useState<DepartmentLevel | null>(null)
  const [draft, setDraft] = useState<AgentSettingsDraft>({})
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const choices = useModelChoices()
  if (!snapshot) {
    return null
  }
  const units = (snapshot.organizationUnits ?? []).filter(
    (unit) => unit.kind !== 'group' || unit.parentId !== null
  )
  const projectName = (projectId: string | null | undefined) =>
    snapshot.projects.find((project) => project.id === projectId)?.displayName
  const chosenUnit = unitId ?? current?.unitId ?? ''
  const chosenLevel = level ?? current?.level ?? 'staff'
  const moved =
    chosenUnit !== (current?.unitId ?? '') || chosenLevel !== (current?.level ?? 'staff')
  const changed = moved || Boolean(draft.model || draft.effort || draft.permission)

  const save = async () => {
    setBusy(true)
    setNote('')
    try {
      const id = agentId ?? (await register?.())
      if (!id) {
        throw new Error('native_agent_name_mapping_unavailable')
      }
      if (moved) {
        await place(id, current?.unitId ?? null, chosenUnit, chosenLevel)
      }
      const failed = await saveAgentSettingsDrafts({ [id]: draft }, { [id]: system })
      setDraft({})
      setUnitId(null)
      setLevel(null)
      window.dispatchEvent(new Event('orca-managed-agent-directory-changed'))
      setNote(failed ? copy('bindFailed') : copy('saved'))
    } catch (cause) {
      // Joining the 通讯录 comes first; its failures (a taken name) have their own wording.
      const message = cause instanceof Error ? cause.message : ''
      setNote(
        /managed_agent_name|managed_agent_registry|native_agent_/.test(message)
          ? managedAgentRegistryFailure(cause)
          : departmentFailure(cause)
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="space-y-2" data-agent-chat-placement>
      <h3 className="text-xs font-medium text-muted-foreground">{copy('department')}</h3>
      <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-1.5">
        <select
          aria-label={copy('department')}
          className={selectClass}
          value={chosenUnit}
          disabled={busy}
          onChange={(event) => setUnitId(event.target.value)}
        >
          <option value="">{copy('unplaced')}</option>
          {units.map((unit) => (
            <option key={unit.id} value={unit.id}>
              {unit.name}
              {projectName(unit.projectId) ? ` · ${projectName(unit.projectId)}` : ''}
            </option>
          ))}
        </select>
        <select
          aria-label={copy('level')}
          className={selectClass}
          value={chosenLevel}
          disabled={busy || !chosenUnit}
          onChange={(event) => setLevel(event.target.value === 'manager' ? 'manager' : 'staff')}
        >
          <option value="manager">{copy('manager')}</option>
          <option value="staff">{copy('staff')}</option>
        </select>
      </div>
      {agentId ? (
        <AgentSettingsFields
          agentId={agentId}
          system={system}
          choices={choices}
          draft={draft}
          disabled={busy}
          onChange={setDraft}
        />
      ) : null}
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={busy || !changed} onClick={() => void save()}>
          {copy('join')}
        </Button>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </div>
    </section>
  )
}
