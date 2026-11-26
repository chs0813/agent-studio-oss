import { useState } from 'react'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { structureCopy as copy, structureFailure } from '@/i18n/managed-agent-structure-copy'
import { projectDepartmentCopy } from '@/i18n/studio-project-department-copy'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import type { OrganizationUnit } from '../../../../shared/managed-agent-structure-types'
import {
  ProjectSourceField,
  createProjectDepartment,
  type ProjectSource
} from './ProjectSourceField'

export type StructureTarget = { kind: 'unit' | 'role'; id: string }
type Kind = OrganizationUnit['kind'] | 'project' | 'role'
const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'

/**
 * Adds or renames a node of the chart. People, levels and approvals live in the department
 * dialog; a project department picks its folder here, once, when it is created.
 */
export function ManagedAgentStructureEditor({
  snapshot,
  target,
  parentUnitId,
  onSave,
  onClose,
  onCreated
}: {
  snapshot: ManagedAgentDirectorySnapshot
  target: StructureTarget | null
  parentUnitId?: string
  onSave: (write: ManagedAgentStructureWrite) => Promise<unknown>
  onClose: () => void
  /** A new department or project department opens for staffing. */
  onCreated?: (unitId: string) => void
}) {
  const units = snapshot.organizationUnits ?? []
  const existingUnit = units.find((unit) => target?.kind === 'unit' && unit.id === target.id)
  const existingRole = snapshot.roles.find(
    (role) => target?.kind === 'role' && role.id === target.id
  )
  const [id] = useState(target?.id ?? `studio-org-${crypto.randomUUID()}`)
  const [kind, setKind] = useState<Kind>(
    existingUnit?.kind ?? (existingRole ? 'role' : units.length ? 'project' : 'group')
  )
  const [name, setName] = useState(existingUnit?.name ?? existingRole?.name ?? '')
  const [parent, setParent] = useState(
    existingUnit?.parentId ?? existingRole?.organizationUnitId ?? parentUnitId ?? units[0]?.id ?? ''
  )
  const [responsibilities, setResponsibilities] = useState(existingRole?.responsibilities ?? '')
  const [source, setSource] = useState<ProjectSource | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const submit = async (remove = false) => {
    setSaving(true)
    setError('')
    try {
      if (kind === 'project') {
        if (!source) {
          throw new Error('studio_project_folder_required')
        }
        onCreated?.(await createProjectDepartment(parent, name.trim(), source))
        onClose()
        return
      }
      if (
        remove &&
        (units.some((entry) => entry.parentId === id) ||
          snapshot.roles.some(
            (role) => role.organizationUnitId === id || role.managerRoleId === id
          ))
      ) {
        throw new Error('managed_agent_structure_reference_in_use')
      }
      const unit: OrganizationUnit | null =
        kind === 'role'
          ? null
          : {
              // Keeps what other panels own: lead post, Room, function, project, routines.
              ...units.find((entry) => entry.id === id),
              id,
              kind,
              name,
              parentId: kind === 'group' ? null : parent || null
            }
      await onSave({
        expectedRevision: snapshot.revision,
        organizationUnits: unit
          ? [...units.filter((entry) => entry.id !== id), ...(remove ? [] : [unit])]
          : units,
        roles:
          kind === 'role' && existingRole
            ? [
                ...snapshot.roles.filter((entry) => entry.id !== id),
                ...(remove
                  ? []
                  : [
                      {
                        ...existingRole,
                        name,
                        responsibilities,
                        organizationUnitId: parent || null
                      }
                    ])
              ]
            : snapshot.roles,
        structurePositions: remove
          ? (snapshot.structurePositions ?? []).filter(
              (entry) => entry.kind !== target?.kind || entry.id !== id
            )
          : (snapshot.structurePositions ?? []),
        appointments:
          remove && kind === 'role' ? [{ roleId: id, projectId: null, agentIds: [] }] : []
      })
      if (!target && unit && unit.kind !== 'group') {
        onCreated?.(id)
      }
      onClose()
    } catch (cause) {
      setError(structureFailure(cause))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent
        className="max-h-[85vh] overflow-y-auto scrollbar-sleek sm:max-w-lg"
        data-structure-editor
      >
        <DialogTitle>{copy(target ? 'edit' : 'newNode')}</DialogTitle>
        <DialogDescription>{copy('help')}</DialogDescription>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          {!target && (
            <label className="block space-y-1 text-sm">
              {copy('newNode')}
              <select
                aria-label={copy('newNode')}
                className={selectClass}
                value={kind}
                onChange={(event) => {
                  const value = event.target.value
                  if (
                    value === 'group' ||
                    value === 'department' ||
                    value === 'team' ||
                    value === 'project'
                  ) {
                    setKind(value)
                  }
                }}
              >
                {!units.length ? (
                  <option value="group">{copy('group')}</option>
                ) : (
                  <>
                    <option value="project">{projectDepartmentCopy('projectKind')}</option>
                    <option value="department">{copy('department')}</option>
                    <option value="team">{copy('team')}</option>
                  </>
                )}
              </select>
            </label>
          )}
          {kind === 'project' && (
            <ProjectSourceField
              projects={snapshot.projects}
              value={source}
              disabled={saving}
              onChange={(next, suggestedName) => {
                setSource(next)
                if (!name.trim() && suggestedName) {
                  setName(suggestedName)
                }
              }}
            />
          )}
          <label className="block space-y-1 text-sm">
            {copy('name')}
            <Input
              value={name}
              required
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {kind !== 'group' && (
            <label className="block space-y-1 text-sm">
              {copy(kind === 'role' ? 'unit' : 'parent')}
              <select
                aria-label={copy(kind === 'role' ? 'unit' : 'parent')}
                className={selectClass}
                value={parent}
                onChange={(event) => setParent(event.target.value)}
                required
              >
                <option value="">{copy('none')}</option>
                {units
                  .filter((unit) => unit.id !== id)
                  .map((unit) => (
                    <option key={unit.id} value={unit.id}>
                      {unit.name}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {kind === 'role' && (
            <label className="block space-y-1 text-sm">
              {copy('responsibilities')}
              <textarea
                className={`${selectClass} min-h-20 py-2`}
                value={responsibilities}
                maxLength={8000}
                onChange={(event) => setResponsibilities(event.target.value)}
              />
            </label>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            {target && (
              <Button
                type="button"
                variant="destructive"
                disabled={saving}
                onClick={() => void submit(true)}
              >
                {copy('remove')}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              className="ml-auto"
              disabled={saving}
              onClick={onClose}
            >
              {copy('cancel')}
            </Button>
            <Button
              type="submit"
              disabled={saving || !name.trim() || (kind === 'project' && !source)}
            >
              {copy('save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
