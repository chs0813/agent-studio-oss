import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { permissionCopy } from '@/i18n/managed-agent-permission-copy'
import { ManagedAgentRolePermissions } from './ManagedAgentRolePermissions'
import { ManagedAgentRolePeople } from './ManagedAgentRolePeople'
import { ManagedAgentRoleHandover } from './ManagedAgentRoleHandover'
import { ManagedAgentRoleModels } from './ManagedAgentRoleModels'
import { agentModelCopy } from '@/i18n/managed-agent-model-copy'
import { Button } from '@/components/ui/button'
import { structureCopy as copy, structureFailure } from '@/i18n/managed-agent-structure-copy'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { ManagedAgentDepartmentSetup } from './ManagedAgentDepartmentSetup'
import { ManagedAgentChiefSetup } from './ManagedAgentChiefSetup'
import { ManagedAgentDepartmentAdd } from './ManagedAgentDepartmentAdd'
import { DepartmentRoutines } from './DepartmentRoutines'
import type { StructureTarget } from './ManagedAgentStructureEditor'

const selectClass = 'h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm'

/**
 * The selected node's details beside the org chart. A position lists its seats (one
 * Agent each, lead first) and is staffed here directly, without the edit dialog.
 */
export function ManagedAgentStructureInspector({
  snapshot,
  agents,
  target,
  disabled,
  onSave,
  onEdit,
  onAddChild,
  onOpenAgent,
  creation
}: {
  snapshot: ManagedAgentDirectorySnapshot
  agents: readonly ManagedAgentInstance[]
  target: StructureTarget | null
  disabled: boolean
  onSave: (write: ManagedAgentStructureWrite) => Promise<unknown>
  onEdit: () => void
  onAddChild: () => void
  /** Show a seated Agent's own profile (its role, name and organization). */
  onOpenAgent?: (agentId: string) => void
  creation?: {
    onInstancesChanged: (agents: ManagedAgentInstance[]) => void
    reload: () => Promise<ManagedAgentDirectorySnapshot | null>
  }
}) {
  useTranslation()
  const [roleTab, setRoleTab] = useState('details')
  const [unitPick, setUnitPick] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const locked = disabled || busy
  const units = snapshot.organizationUnits ?? []
  const unit = units.find((entry) => target?.kind === 'unit' && entry.id === target.id)
  const role = snapshot.roles.find((entry) => target?.kind === 'role' && entry.id === target.id)

  // A position saved before the tree existed hangs loose; place it under a unit here.
  const moveRole = async (roleId: string, unitId: string) => {
    setBusy(true)
    setError('')
    try {
      await onSave({
        expectedRevision: snapshot.revision,
        organizationUnits: units,
        roles: snapshot.roles.map((entry) =>
          entry.id === roleId ? { ...entry, organizationUnitId: unitId } : entry
        ),
        structurePositions: snapshot.structurePositions ?? [],
        appointments: []
      })
      setUnitPick('')
    } catch (cause) {
      setError(structureFailure(cause))
    } finally {
      setBusy(false)
    }
  }

  if (!unit && !role) {
    return (
      <aside
        className="hidden w-80 shrink-0 border-l border-border p-4 text-sm text-muted-foreground lg:block"
        data-structure-inspector
      >
        {copy('selectNode')}
        {creation ? (
          <div className="mt-4">
            <ManagedAgentDepartmentAdd disabled={disabled} onAdded={creation.reload} />
          </div>
        ) : null}
      </aside>
    )
  }

  if (unit) {
    const childUnits = units.filter((entry) => entry.parentId === unit.id)
    const positions = snapshot.roles.filter((entry) => entry.organizationUnitId === unit.id)
    return (
      <aside
        className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border p-4 scrollbar-sleek"
        data-structure-inspector
      >
        <div>
          <p className="text-xs text-muted-foreground">{copy(unit.kind)}</p>
          <p className="text-base font-semibold">{unit.name}</p>
        </div>
        <dl className="space-y-1 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{copy('childUnits')}</dt>
            <dd>{childUnits.length}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">{copy('positions')}</dt>
            <dd>{positions.length}</dd>
          </div>
        </dl>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={disabled} onClick={onEdit}>
            {copy('edit')}
          </Button>
          <Button variant="outline" size="sm" disabled={disabled} onClick={onAddChild}>
            {copy('addChild')}
          </Button>
        </div>
        {unit.kind === 'group' && unit.parentId === null && creation ? (
          <ManagedAgentChiefSetup
            snapshot={snapshot}
            root={unit}
            agents={agents}
            disabled={disabled}
            onChanged={creation.reload}
          />
        ) : null}
        {unit.kind !== 'group' && creation ? (
          <ManagedAgentDepartmentSetup
            snapshot={snapshot}
            unit={unit}
            disabled={disabled}
            onChanged={creation.reload}
          />
        ) : null}
        {/* The company root's routines run for the 总管 post (daily report, morning brief). */}
        {unit.kind !== 'group' || unit.parentId === null ? (
          <DepartmentRoutines
            key={unit.id}
            snapshot={snapshot}
            unit={unit}
            disabled={disabled}
            onSave={onSave}
          />
        ) : null}
      </aside>
    )
  }

  if (!role) {
    return null
  }
  return (
    <aside
      className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border p-4 scrollbar-sleek"
      data-structure-inspector
    >
      <div>
        <p className="text-xs text-muted-foreground">
          {copy('role')}
          {role.organizationUnitId
            ? ` · ${units.find((entry) => entry.id === role.organizationUnitId)?.name ?? ''}`
            : ''}
        </p>
        <p className="text-base font-semibold">{role.name}</p>
      </div>
      <Tabs key={role.id} value={roleTab} onValueChange={setRoleTab} className="grid gap-3">
        <TabsList className="grid h-9 w-full grid-cols-4">
          <TabsTrigger value="details" className="min-w-0 px-1 text-xs">
            {permissionCopy('details')}
          </TabsTrigger>
          <TabsTrigger value="permissions" className="min-w-0 px-1 text-xs">
            {permissionCopy('permissions')}
          </TabsTrigger>
          <TabsTrigger value="people" className="min-w-0 px-1 text-xs">
            {permissionCopy('people')}
          </TabsTrigger>
          <TabsTrigger value="models" className="min-w-0 px-1 text-xs">
            {agentModelCopy('tab')}
          </TabsTrigger>
        </TabsList>
        <TabsContent
          value="details"
          forceMount
          hidden={roleTab !== 'details'}
          className="space-y-3"
        >
          {role.responsibilities ? (
            <p className="whitespace-pre-line text-sm text-muted-foreground">
              {role.responsibilities}
            </p>
          ) : null}
          {!role.organizationUnitId && units.length > 0 && (
            <section className="flex flex-col gap-2 rounded-md border border-dashed border-border p-3">
              <p className="text-sm text-muted-foreground">{copy('looseRole')}</p>
              <div className="flex gap-2">
                <select
                  aria-label={copy('unit')}
                  className={selectClass}
                  value={unitPick}
                  disabled={locked}
                  onChange={(event) => setUnitPick(event.target.value)}
                >
                  <option value="">{copy('unit')}</option>
                  {units.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.name}
                    </option>
                  ))}
                </select>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={locked || !unitPick}
                  onClick={() => void moveRole(role.id, unitPick)}
                >
                  {copy('save')}
                </Button>
              </div>
            </section>
          )}
          <Button variant="outline" size="sm" disabled={disabled} onClick={onEdit}>
            {copy('edit')}
          </Button>
        </TabsContent>
        <TabsContent value="models">
          <ManagedAgentRoleModels
            key={`${role.id}:${role.suggestedModelTier ?? 'system'}`}
            snapshot={snapshot}
            agents={agents}
            role={role}
            disabled={disabled}
            onSave={onSave}
            reload={creation?.reload}
          />
        </TabsContent>
        <TabsContent value="permissions" forceMount hidden={roleTab !== 'permissions'}>
          <ManagedAgentRolePermissions
            snapshot={snapshot}
            roleId={role.id}
            disabled={disabled}
            onSave={onSave}
          />
        </TabsContent>
        <TabsContent value="people" forceMount hidden={roleTab !== 'people'}>
          <ManagedAgentRolePeople
            snapshot={snapshot}
            agents={agents}
            role={role}
            disabled={disabled}
            onSave={onSave}
            onOpenAgent={onOpenAgent}
            creation={creation}
          />
          {creation ? (
            <ManagedAgentRoleHandover
              role={role}
              seats={snapshot.profiles
                .filter((profile) =>
                  profile.assignments.some(
                    (entry) => entry.projectId === null && entry.roleIds.includes(role.id)
                  )
                )
                .map((profile) => profile.agentId)}
              agents={agents}
              disabled={disabled}
              onDone={() => void creation.reload()}
            />
          ) : null}
        </TabsContent>
      </Tabs>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </aside>
  )
}
