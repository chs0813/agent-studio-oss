import { useEffect, useMemo, useState } from 'react'
import { i18n } from '@/i18n/i18n'
import { createAgentCopy as copy } from '@/i18n/managed-agent-create-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import {
  currentRoleTemplates,
  type CustomRoleTemplateWrite,
  type RoleLibraryEntry
} from '../../../../shared/role-library'
import {
  workBuddyExpertRoleContent,
  workBuddyExpertText,
  workBuddyTeamRoleContent,
  type WorkBuddyExpert
} from '../../../../shared/workbuddy-expert'
import { expertRoleName } from './WorkBuddyExpertImport'

const TEAM_PREFIX = 'team:'

/**
 * A WorkBuddy expert or a whole expert team as the new Agent's role. Offered only for WorkBuddy,
 * whose Agents can use the experts' own tools; the pick is saved as a custom role (picking it
 * again updates that role) and selected like any other role.
 */
export function WorkBuddyExpertField({
  snapshot,
  disabled,
  onSave,
  onSelect
}: {
  snapshot: ManagedAgentDirectorySnapshot
  disabled: boolean
  onSave: (write: CustomRoleTemplateWrite) => Promise<ManagedAgentDirectorySnapshot>
  onSelect: (role: RoleLibraryEntry) => void
}): React.JSX.Element | null {
  const [experts, setExperts] = useState<WorkBuddyExpert[] | null>(null)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const read = window.api.managedAgents?.workbuddyExperts
    ;(read ? read() : Promise.resolve([])).then(
      (next) => active && setExperts(next),
      () => active && setExperts([])
    )
    return () => {
      active = false
    }
  }, [])

  const teams = useMemo(
    () =>
      [...new Set((experts ?? []).map((expert) => expert.team))].map((team) => ({
        team,
        members: (experts ?? []).filter((expert) => expert.team === team)
      })),
    [experts]
  )

  const language = i18n.language === 'zh' ? 'zh' : 'en'

  if (experts?.length === 0) {
    return (
      <div className="grid gap-2">
        <span className="text-sm font-medium">{copy('expert')}</span>
        <p className="text-xs text-muted-foreground">{copy('expertEmpty')}</p>
      </div>
    )
  }

  const pick = async (next: string) => {
    setValue(next)
    setError('')
    if (!next) {
      return
    }
    const team = next.startsWith(TEAM_PREFIX)
      ? teams.find((entry) => entry.team === next.slice(TEAM_PREFIX.length))
      : null
    const expert = team ? null : (experts ?? []).find((entry) => entry.key === next)
    const entry = team
      ? {
          name: `WorkBuddy · ${team.team}`.slice(0, 80),
          content: workBuddyTeamRoleContent(team.team, team.members)
        }
      : expert
        ? { name: expertRoleName(expert), content: workBuddyExpertRoleContent(expert) }
        : null
    if (!entry) {
      return
    }
    const { name, content } = entry
    setBusy(true)
    try {
      const existing = (snapshot.roleTemplates ?? []).find((role) => role.name === name)
      const saved = await onSave({
        ...(existing ? { id: existing.id } : {}),
        name,
        content,
        expectedRevision: snapshot.revision
      })
      const role = currentRoleTemplates(saved.roleTemplates).find((entry) => entry.name === name)
      if (role) {
        onSelect(role)
      }
    } catch {
      setError(copy('expertFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-1.5 text-sm" data-workbuddy-expert-field>
      <span className="font-medium">{copy('expert')}</span>
      <select
        aria-label={copy('expert')}
        className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
        value={value}
        disabled={disabled || busy || experts === null}
        onChange={(event) => void pick(event.target.value)}
      >
        <option value="">{experts === null ? '…' : copy('expertNone')}</option>
        {teams.map(({ team, members }) => (
          <optgroup key={team} label={team}>
            {members.length > 1 ? (
              <option
                value={`${TEAM_PREFIX}${team}`}
                title={members[0] ? workBuddyExpertText(members[0], language).teamDescription : ''}
              >
                {copy('expertTeam', { team, count: members.length })}
              </option>
            ) : null}
            {members.map((expert) => {
              const text = workBuddyExpertText(expert, language)
              return (
                <option key={expert.key} value={expert.key} title={text.description}>
                  {text.name}
                </option>
              )
            })}
          </optgroup>
        ))}
      </select>
      <span className="text-xs text-muted-foreground">{copy('expertHint')}</span>
      {error ? (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  )
}
