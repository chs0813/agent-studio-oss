import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { departmentCopy as copy, departmentFailure } from '@/i18n/studio-department-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { OrganizationUnit } from '../../../../shared/managed-agent-structure-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm'

/**
 * Seats the 总管 on the organization's root: the post every department lead reports to. Studio
 * opens the 总管's own Room, where the operator hands it work, and seats it with the managers.
 */
export function ManagedAgentChiefSetup({
  snapshot,
  root,
  agents,
  disabled,
  onChanged
}: {
  snapshot: ManagedAgentDirectorySnapshot
  root: OrganizationUnit
  agents: readonly ManagedAgentInstance[]
  disabled: boolean
  onChanged: () => Promise<unknown>
}): React.JSX.Element {
  const holder = snapshot.profiles.find((profile) =>
    profile.assignments.some(
      (assignment) =>
        assignment.projectId === null && assignment.roleIds.includes(root.leadRoleId ?? '')
    )
  )?.agentId
  const [agentId, setAgentId] = useState(holder ?? '')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const submit = async () => {
    setBusy(true)
    setError('')
    setNote('')
    try {
      await window.api.roomV2.setupChief({ agentId })
      setNote(copy('chiefReady'))
      await onChanged()
    } catch (cause) {
      setError(departmentFailure(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="grid gap-2 border-t border-border pt-4" data-chief-setup>
      <h3 className="text-sm font-semibold">{copy('chiefHeading')}</h3>
      <p className="text-xs text-muted-foreground">{copy('chiefIntro')}</p>
      <label className="grid gap-1 text-xs">
        <span>{copy('chiefAgent')}</span>
        <select
          className={selectClass}
          value={agentId}
          disabled={disabled || busy}
          data-chief-agent
          onChange={(event) => setAgentId(event.target.value)}
        >
          <option value="" disabled>
            {copy('chiefPick')}
          </option>
          {agents.map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.displayName}
            </option>
          ))}
        </select>
      </label>
      <Button
        size="sm"
        disabled={disabled || busy || !agentId}
        data-chief-save
        onClick={() => void submit()}
      >
        {copy('chiefSave')}
      </Button>
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
