import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { profileCopy as copy } from '@/i18n/managed-agent-profile-copy'
import type {
  ManagedAgentAssignment,
  ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import { ManagedAgentRoleOption } from './ManagedAgentRoleOption'

export function ManagedAgentProfileFields({
  snapshot,
  assignments,
  onChange,
  disabled = false
}: {
  snapshot: ManagedAgentDirectorySnapshot
  assignments: ManagedAgentAssignment[]
  onChange: (value: ManagedAgentAssignment[]) => void
  disabled?: boolean
}) {
  const update = (index: number, value: Partial<ManagedAgentAssignment>) =>
    onChange(assignments.map((entry, i) => (i === index ? { ...entry, ...value } : entry)))
  const toggleRole = (
    index: number,
    entry: ManagedAgentAssignment,
    roleId: string,
    checked: boolean
  ): void =>
    update(index, {
      roleIds: checked ? [...entry.roleIds, roleId] : entry.roleIds.filter((id) => id !== roleId)
    })
  // Department posts are taken through the department controls and hold for the unit's project;
  // a project here only takes roles outside the organization tree.
  const offered = (entry: ManagedAgentAssignment) =>
    snapshot.roles.filter(
      (role) =>
        !entry.roleIds.includes(role.id) && (entry.projectId === null || !role.organizationUnitId)
    )
  const nextProject = [null, ...snapshot.projects.map((project) => project.id)].find(
    (id) => !assignments.some((entry) => entry.projectId === id)
  )
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-4" data-agent-profile-fields>
      <legend className="mb-2 text-sm font-medium">{copy('title')}</legend>
      <p className="text-xs text-muted-foreground">{copy('projectHelp')}</p>
      {assignments.map((entry, index) => (
        <div
          key={entry.projectId ?? 'unassigned'}
          className="grid gap-3 border-l-2 border-border pl-3"
          data-agent-membership
        >
          <label className="grid gap-1 text-sm">
            {copy('project')}
            <select
              aria-label={copy('project')}
              data-agent-profile-project
              value={entry.projectId ?? ''}
              onChange={(event) => update(index, { projectId: event.target.value || null })}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              <option
                value=""
                disabled={
                  entry.projectId !== null && assignments.some((item) => item.projectId === null)
                }
              >
                {copy('unassigned')}
              </option>
              {entry.projectId &&
                !snapshot.projects.some((project) => project.id === entry.projectId) && (
                  <option value={entry.projectId}>
                    {copy('missingProject')}: {entry.projectId}
                  </option>
                )}
              {snapshot.projects.map((project) => (
                <option
                  key={project.id}
                  value={project.id}
                  disabled={
                    project.id !== entry.projectId &&
                    assignments.some((item) => item.projectId === project.id)
                  }
                >
                  {project.displayName}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1 text-sm">{copy('roles')}</legend>
            {snapshot.roles
              .filter((role) => entry.roleIds.includes(role.id))
              .map((role) => (
                <ManagedAgentRoleOption
                  key={role.id}
                  role={role}
                  checked
                  onToggle={(checked) => toggleRole(index, entry, role.id, checked)}
                />
              ))}
            {entry.roleIds.length === 0 && (
              <p className="text-xs text-muted-foreground">{copy('noRoleSelected')}</p>
            )}
            {entry.roleIds
              .filter((id) => !snapshot.roles.some((role) => role.id === id))
              .map((id) => (
                <label key={id} className="text-sm">
                  <input
                    type="checkbox"
                    checked
                    onChange={() =>
                      update(index, { roleIds: entry.roleIds.filter((value) => value !== id) })
                    }
                  />{' '}
                  {copy('missingRole')}: {id}
                </label>
              ))}
            {offered(entry).length > 0 && (
              <details className="group" data-agent-profile-more-roles>
                <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                  {copy('moreRoles')}
                </summary>
                <div className="mt-1.5 grid gap-1.5">
                  {offered(entry).map((role) => (
                    <ManagedAgentRoleOption
                      key={role.id}
                      role={role}
                      checked={false}
                      onToggle={(checked) => toggleRole(index, entry, role.id, checked)}
                    />
                  ))}
                </div>
              </details>
            )}
          </fieldset>
          <label className="grid gap-1 text-sm">
            {copy('duties')}
            <Textarea
              data-agent-profile-duties
              value={entry.responsibilities}
              onChange={(event) => update(index, { responsibilities: event.target.value })}
              maxLength={8000}
              rows={3}
            />
          </label>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="justify-self-start"
            onClick={() => onChange(assignments.filter((_, i) => i !== index))}
          >
            {copy('remove')}
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="justify-self-start"
        disabled={nextProject === undefined || assignments.length >= 50}
        onClick={() => {
          if (nextProject !== undefined) {
            onChange([
              ...assignments,
              { projectId: nextProject, roleIds: [], responsibilities: '' }
            ])
          }
        }}
      >
        {copy('add')}
      </Button>
      <p className="text-xs text-muted-foreground">{copy('boundary')}</p>
    </fieldset>
  )
}
