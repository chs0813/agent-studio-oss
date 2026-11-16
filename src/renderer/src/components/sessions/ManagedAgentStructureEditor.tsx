import { useState } from 'react'
import { modelTierCopy } from '@/i18n/model-tier-copy'
import { MODEL_TIERS, type ModelTier } from '../../../../shared/studio-model-tiers'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { structureCopy as copy, structureFailure } from '@/i18n/managed-agent-structure-copy'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import type { OrganizationUnit } from '../../../../shared/managed-agent-structure-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { ManagedAgentDirectoryCreation } from './ManagedAgentDirectoryCreation'
import { canRebaseStructureAfterCreation } from './managed-agent-structure-draft'

export type StructureTarget = { kind: 'unit' | 'role'; id: string }
const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'

export function ManagedAgentStructureEditor({
  snapshot,
  agents,
  target,
  parentUnitId,
  onSave,
  onClose,
  creation
}: {
  snapshot: ManagedAgentDirectorySnapshot
  agents: readonly Pick<ManagedAgentInstance, 'id' | 'displayName'>[]
  target: StructureTarget | null
  parentUnitId?: string
  onSave: (write: ManagedAgentStructureWrite) => Promise<unknown>
  onClose: () => void
  creation?: {
    onInstancesChanged: (agents: ManagedAgentInstance[]) => void
    reload: () => Promise<ManagedAgentDirectorySnapshot | null>
  }
}) {
  const [base, setBase] = useState(snapshot)
  const units = base.organizationUnits ?? []
  const existingUnit = units.find((unit) => target?.kind === 'unit' && unit.id === target.id)
  const existingRole = base.roles.find((role) => target?.kind === 'role' && role.id === target.id)
  const [id] = useState(target?.id ?? `studio-org-${crypto.randomUUID()}`)
  const [kind, setKind] = useState<OrganizationUnit['kind'] | 'role'>(
    existingUnit?.kind ?? (existingRole ? 'role' : units.length ? 'department' : 'group')
  )
  const [name, setName] = useState(existingUnit?.name ?? existingRole?.name ?? '')
  const [parent, setParent] = useState(
    existingUnit?.parentId ?? existingRole?.organizationUnitId ?? parentUnitId ?? units[0]?.id ?? ''
  )
  const [manager, setManager] = useState(existingRole?.managerRoleId ?? '')
  const [tier, setTier] = useState<ModelTier | ''>(existingRole?.suggestedModelTier ?? '')
  const [responsibilities, setResponsibilities] = useState(existingRole?.responsibilities ?? '')
  const [candidateIds, setCandidateIds] = useState(
    base.profiles
      .filter((profile) =>
        profile.assignments.some(
          (assignment) => assignment.projectId === null && assignment.roleIds.includes(id)
        )
      )
      .map((profile) => profile.agentId)
  )
  const [primary, setPrimary] = useState(existingRole?.primaryAgentId ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const projectCandidates = base.profiles
    .filter((profile) =>
      profile.assignments.some(
        (assignment) => assignment.projectId !== null && assignment.roleIds.includes(id)
      )
    )
    .map((profile) => profile.agentId)
  const eligible = new Set([...candidateIds, ...projectCandidates])

  const submit = async (remove = false) => {
    setSaving(true)
    setError('')
    try {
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
      if (
        remove &&
        (units.some((entry) => entry.parentId === id) ||
          base.roles.some((role) => role.organizationUnitId === id || role.managerRoleId === id))
      ) {
        throw new Error('managed_agent_structure_reference_in_use')
      }
      const role = {
        ...existingRole,
        id,
        name,
        responsibilities,
        organizationUnitId: parent || null,
        managerRoleId: manager || null,
        suggestedModelTier: tier || null,
        primaryAgentId: primary || null
      }
      await onSave({
        expectedRevision: base.revision,
        organizationUnits: unit
          ? [...units.filter((entry) => entry.id !== id), ...(remove ? [] : [unit])]
          : units,
        roles:
          kind === 'role'
            ? [...base.roles.filter((entry) => entry.id !== id), ...(remove ? [] : [role])]
            : base.roles,
        structurePositions: remove
          ? (base.structurePositions ?? []).filter(
              (entry) => entry.kind !== target?.kind || entry.id !== id
            )
          : (base.structurePositions ?? []),
        appointments:
          kind === 'role' && !remove
            ? [{ roleId: id, projectId: null, agentIds: candidateIds }]
            : []
      })
      onClose()
    } catch (cause) {
      setError(structureFailure(cause))
    } finally {
      setSaving(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) {
          onClose()
        }
      }}
    >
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
                    value === 'role'
                  ) {
                    setKind(value)
                  }
                }}
              >
                {!units.length ? (
                  <option value="group">{copy('group')}</option>
                ) : (
                  <>
                    <option value="department">{copy('department')}</option>
                    <option value="team">{copy('team')}</option>
                    <option value="role">{copy('role')}</option>
                  </>
                )}
              </select>
            </label>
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
            <>
              <label className="block space-y-1 text-sm">
                {copy('manager')}
                <select
                  aria-label={copy('manager')}
                  className={selectClass}
                  value={manager}
                  onChange={(event) => setManager(event.target.value)}
                >
                  <option value="">{copy('none')}</option>
                  {base.roles
                    .filter((role) => role.id !== id)
                    .map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block space-y-1 text-sm">
                {modelTierCopy('postTier')}
                <select
                  aria-label={modelTierCopy('postTier')}
                  className={selectClass}
                  value={tier}
                  onChange={(event) =>
                    setTier(MODEL_TIERS.find((entry) => entry === event.target.value) ?? '')
                  }
                >
                  <option value="">{modelTierCopy('postTierDefault')}</option>
                  {MODEL_TIERS.map((entry) => (
                    <option key={entry} value={entry}>
                      {modelTierCopy(entry)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1 text-sm">
                {copy('responsibilities')}
                <textarea
                  className={`${selectClass} min-h-20 py-2`}
                  value={responsibilities}
                  maxLength={8000}
                  onChange={(event) => setResponsibilities(event.target.value)}
                />
              </label>
              <fieldset className="space-y-2 rounded-md border border-border p-3">
                <legend className="px-1 text-sm">{copy('candidates')}</legend>
                <p className="text-xs text-muted-foreground">{copy('candidatesHelp')}</p>
                <div className="max-h-36 space-y-1 overflow-y-auto scrollbar-sleek">
                  {agents.map((agent) => (
                    <label key={agent.id} className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={candidateIds.includes(agent.id)}
                        onChange={(event) => {
                          setCandidateIds(
                            event.target.checked
                              ? [...candidateIds, agent.id]
                              : candidateIds.filter((value) => value !== agent.id)
                          )
                          if (
                            !event.target.checked &&
                            primary === agent.id &&
                            !projectCandidates.includes(agent.id)
                          ) {
                            setPrimary('')
                          }
                        }}
                      />
                      {agent.displayName}
                    </label>
                  ))}
                </div>
                {creation && (
                  <ManagedAgentDirectoryCreation
                    defaultSystem="codex"
                    disabled={saving}
                    onInstancesChanged={creation.onInstancesChanged}
                    onCreated={(agent) => {
                      void creation.reload().then((next) => {
                        if (!next || !canRebaseStructureAfterCreation(base, next, agent.id)) {
                          setError(copy('conflict'))
                          return
                        }
                        setBase(next)
                        setCandidateIds((ids) => [...new Set([...ids, agent.id])])
                      })
                    }}
                  />
                )}
              </fieldset>
              <label className="block space-y-1 text-sm">
                {copy('primary')}
                <select
                  aria-label={copy('primary')}
                  className={selectClass}
                  value={primary}
                  onChange={(event) => setPrimary(event.target.value)}
                >
                  <option value="">{copy('vacant')}</option>
                  {agents
                    .filter((agent) => eligible.has(agent.id))
                    .map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {agent.displayName}
                      </option>
                    ))}
                </select>
              </label>
            </>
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
            <Button type="submit" disabled={saving || !name.trim()}>
              {copy('save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
