import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { departmentCopy as copy, departmentFailure } from '@/i18n/studio-department-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { OrganizationUnit } from '../../../../shared/managed-agent-structure-types'

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-3 text-sm'

/**
 * Makes an organization unit a working department: its lead post, its business project and its
 * own Room. Studio adds everyone seated in the unit to that Room, authorizes the lead to hand out
 * member tasks, and sends any tickets that were waiting for this department.
 */
export function ManagedAgentDepartmentSetup({
  snapshot,
  unit,
  disabled,
  onChanged
}: {
  snapshot: ManagedAgentDirectorySnapshot
  unit: OrganizationUnit
  disabled: boolean
  onChanged: () => Promise<unknown>
}): React.JSX.Element {
  const posts = snapshot.roles.filter((role) => role.organizationUnitId === unit.id)
  const [lead, setLead] = useState(unit.leadRoleId ?? posts[0]?.id ?? '')
  const [project, setProject] = useState(unit.projectId ?? '')
  const [job, setJob] = useState<OrganizationUnit['function'] | ''>(unit.function ?? '')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const submit = async () => {
    setBusy(true)
    setError('')
    setNote('')
    try {
      const result = await window.api.roomV2.setupDepartment({
        unitId: unit.id,
        leadRoleId: lead,
        projectId: project || null,
        function: job || null
      })
      setNote(copy(result.dispatch === 'granted' ? 'ready' : 'needsProject'))
      await onChanged()
    } catch (cause) {
      setError(departmentFailure(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="grid gap-2 border-t border-border pt-4" data-department-setup>
      <h3 className="text-sm font-semibold">{copy('heading')}</h3>
      <p className="text-xs text-muted-foreground">{copy('intro')}</p>
      {posts.length === 0 ? (
        <p className="text-xs text-muted-foreground">{copy('noPosts')}</p>
      ) : (
        <>
          <label className="grid gap-1 text-xs">
            <span>{copy('lead')}</span>
            <select
              className={selectClass}
              value={lead}
              disabled={disabled || busy}
              data-department-lead
              onChange={(event) => setLead(event.target.value)}
            >
              <option value="" disabled>
                {copy('pickLead')}
              </option>
              {posts.map((post) => (
                <option key={post.id} value={post.id}>
                  {post.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-xs">
            <span>{copy('function')}</span>
            <select
              className={selectClass}
              value={job ?? ''}
              disabled={disabled || busy}
              data-department-function
              onChange={(event) => {
                const value = event.target.value
                setJob(
                  value === 'think_tank' ||
                    value === 'business_development' ||
                    value === 'efficiency' ||
                    value === 'operations'
                    ? value
                    : ''
                )
              }}
            >
              <option value="">{copy('functionNone')}</option>
              <option value="think_tank">{copy('functionThinkTank')}</option>
              <option value="business_development">{copy('functionBusiness')}</option>
              <option value="efficiency">{copy('functionEfficiency')}</option>
              <option value="operations">{copy('functionOperations')}</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs">
            <span>{copy('project')}</span>
            <select
              className={selectClass}
              value={project}
              disabled={disabled || busy}
              data-department-project
              onChange={(event) => setProject(event.target.value)}
            >
              <option value="">{copy('noProject')}</option>
              {snapshot.projects.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.displayName}
                </option>
              ))}
            </select>
            <span className="text-muted-foreground">{copy('projectHint')}</span>
          </label>
          <Button
            size="sm"
            disabled={disabled || busy || !lead}
            data-department-room
            onClick={() => void submit()}
          >
            {copy(unit.roomId ? 'update' : 'create')}
          </Button>
        </>
      )}
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  )
}
