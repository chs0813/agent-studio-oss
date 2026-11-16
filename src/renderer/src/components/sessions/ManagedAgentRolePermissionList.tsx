import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger
} from '@/components/ui/accordion'
import {
  permissionCopy as copy,
  permissionGroup,
  permissionLabel
} from '@/i18n/managed-agent-permission-copy'
import type {
  StudioPermissionCatalogEntry,
  StudioPermissionId,
  StudioRolePermissions
} from '../../../../shared/studio-role-permissions'

export function ManagedAgentRolePermissionList({
  catalog,
  draft,
  locked,
  onChange
}: {
  catalog: readonly StudioPermissionCatalogEntry[]
  draft: StudioRolePermissions
  locked: boolean
  onChange: (id: StudioPermissionId, value: string) => void
}): React.JSX.Element {
  const groups = [...new Set(catalog.map((entry) => entry.group))]
  return (
    <Accordion type="multiple" defaultValue={['organization']}>
      {groups.map((group) => (
        <AccordionItem key={group} value={group}>
          <AccordionTrigger className="py-2 text-sm">{permissionGroup(group)}</AccordionTrigger>
          <AccordionContent className="grid gap-2">
            {catalog
              .filter((entry) => entry.group === group)
              .map((entry) => (
                <div className="grid gap-1.5 rounded-md border border-border p-2.5" key={entry.id}>
                  <span className="text-sm font-medium">{permissionLabel(entry)}</span>
                  {entry.roleEditable ? (
                    <select
                      aria-label={permissionLabel(entry)}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                      value={draft[entry.id] ?? 'inherit'}
                      disabled={locked}
                      onChange={(event) => onChange(entry.id, event.target.value)}
                    >
                      <option value="inherit">{copy('inherit')}</option>
                      <option value="allow">{copy('allow')}</option>
                      <option value="deny">{copy('deny')}</option>
                      <option value="approval">{copy('approval')}</option>
                    </select>
                  ) : (
                    <span className="text-xs text-muted-foreground">{copy('original')}</span>
                  )}
                  {entry.applicableSystems.length ? (
                    <p
                      className="text-xs text-muted-foreground"
                      title={entry.applicableSystems.join(' · ')}
                    >
                      {copy('systems')}: {entry.applicableSystems.length}
                    </p>
                  ) : null}
                </div>
              ))}
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  )
}
