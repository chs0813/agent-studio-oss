import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  organizationEditCopy as copy,
  organizationEditFailure
} from '@/i18n/managed-agent-organization-edit-copy'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type {
  ManagedAgentOrganizationRelation,
  ManagedAgentOrganizationView
} from '../../../../shared/managed-agent-organization-types'
import { assertOrganizationRelations } from '../../../../shared/managed-agent-organization-validation'

export function ManagedAgentOrganizationRelations({
  view,
  members,
  open,
  onOpenChange,
  onChange,
  disabled
}: {
  view: ManagedAgentOrganizationView
  members: readonly ManagedAgentInstance[]
  open: boolean
  onOpenChange: (value: boolean) => void
  onChange: (update: (view: ManagedAgentOrganizationView) => ManagedAgentOrganizationView) => void
  disabled: boolean
}) {
  const [source, setSource] = useState(members[0]?.id ?? '')
  const [target, setTarget] = useState(members[1]?.id ?? '')
  const [kind, setKind] = useState<ManagedAgentOrganizationRelation['kind']>('reports-to')
  const [error, setError] = useState('')
  const names = new Map(members.map((member) => [member.id, member.displayName]))
  const changeRelations = (relations: ManagedAgentOrganizationRelation[], validate = true) => {
    try {
      if (validate) {
        assertOrganizationRelations({ ...view, relations }, new Set(names.keys()))
      }
      onChange((current) => ({ ...current, relations }))
      setError('')
    } catch (cause) {
      setError(organizationEditFailure(cause))
    }
  }
  return (
    <Dialog open={open} onOpenChange={(value) => !disabled && onOpenChange(value)}>
      <DialogContent data-organization-relations-dialog className="max-h-[85vh]">
        <DialogHeader>
          <DialogTitle>{copy('relations')}</DialogTitle>
          <DialogDescription>{copy('relationHelp')}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={disabled} className="grid gap-3">
          <label className="grid gap-1 text-sm">
            {copy('source')}
            <select
              data-organization-relation-source
              value={source}
              onChange={(event) => setSource(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-2"
            >
              <option value="" />
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.displayName}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            {copy('kind')}
            <select
              data-organization-relation-kind
              value={kind}
              onChange={(event) =>
                setKind(event.target.value === 'reports-to' ? 'reports-to' : 'collaborates-with')
              }
              className="h-9 rounded-md border border-input bg-background px-2"
            >
              <option value="reports-to">{copy('reportsTo')}</option>
              <option value="collaborates-with">{copy('collaboration')}</option>
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            {copy('target')}
            <select
              data-organization-relation-target
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              className="h-9 rounded-md border border-input bg-background px-2"
            >
              <option value="" />
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.displayName}
                </option>
              ))}
            </select>
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={!source || !target}
            data-organization-relation-add
            onClick={() =>
              changeRelations([
                ...view.relations,
                {
                  id: crypto.randomUUID(),
                  kind,
                  sourceAgentId: source,
                  targetAgentId: target,
                  active: true
                }
              ])
            }
          >
            {copy('add')}
          </Button>
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <ScrollArea className="min-h-0 max-h-48">
          <div className="grid gap-2">
            {!view.relations.length && (
              <p className="text-sm text-muted-foreground">{copy('noRelations')}</p>
            )}
            {view.relations.map((relation) => (
              <div
                key={relation.id}
                className="flex items-center gap-2 rounded-md border border-border p-2"
                data-organization-relation-row={relation.id}
                data-relation-active={relation.active}
              >
                <p className="min-w-0 flex-1 text-sm">
                  {names.get(relation.sourceAgentId) ?? copy('unavailableAgent')}{' '}
                  {copy(relation.kind === 'reports-to' ? 'reportsTo' : 'collaboration')}{' '}
                  {names.get(relation.targetAgentId) ?? copy('unavailableAgent')}
                  {!relation.active && (
                    <span className="block text-xs text-muted-foreground">{copy('retired')}</span>
                  )}
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  data-organization-relation-toggle
                  onClick={() =>
                    changeRelations(
                      view.relations.map((entry) =>
                        entry.id === relation.id ? { ...entry, active: !entry.active } : entry
                      ),
                      !relation.active
                    )
                  }
                >
                  {copy(relation.active ? 'retire' : 'restore')}
                </Button>
              </div>
            ))}
          </div>
        </ScrollArea>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={disabled}
            data-organization-relations-preview
          >
            {copy('preview')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
