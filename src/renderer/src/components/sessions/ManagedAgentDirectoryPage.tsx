import { ManagedAgentDirectoryToolbar } from './ManagedAgentDirectoryToolbar'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import { translateProjectExtension as copy } from '@/i18n/project-extension-copy'
import { organizationCopy as orgCopy } from '@/i18n/managed-agent-organization-copy'
import {
  ManagedAgentDirectoryAdvanced,
  ManagedAgentDirectoryIdentity
} from './ManagedAgentDirectoryIdentity'
import { structureCopy } from '@/i18n/managed-agent-structure-copy'
import { ManagedAgentProfileEditor } from './ManagedAgentProfileEditor'
import { ManagedAgentOrganizationWorkspace } from './ManagedAgentOrganizationWorkspace'
import { ManagedAgentStructureCanvas } from './ManagedAgentStructureCanvas'
import { ManagedAgentOrganizationProfileRelations } from './ManagedAgentOrganizationProfileRelations'
import { scopeValue } from './managed-agent-organization-projection'
import { useManagedAgentDirectory } from './managed-agent-directory-context'
import { RoleLibraryPanel } from './RoleLibraryPanel'
import { ManagedAgentDirectoryFilters } from './ManagedAgentDirectoryFilters'
import { ManagedAgentOrganizationList } from './ManagedAgentOrganizationList'

/** Global organization navigation and this workspace share the shell's single registry and edit state. */
export function ManagedAgentDirectoryPage(): React.JSX.Element | null {
  const directory = useManagedAgentDirectory()
  if (!directory) {
    return null
  }
  const { registry, governance, view, setSelectedId, selected } = directory
  const { managedInstances } = registry

  if (view === 'roles') {
    return (
      <div
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
        data-agent-directory-detail
      >
        <ManagedAgentDirectoryToolbar />
        {governance.snapshot ? (
          <RoleLibraryPanel snapshot={governance.snapshot} onSave={governance.saveRoleTemplate} />
        ) : (
          <p className="p-5 text-sm text-muted-foreground">{governance.error}</p>
        )}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background" data-agent-directory-detail>
      <ManagedAgentDirectoryToolbar />
      <ManagedAgentDirectoryFilters />
      <div className="relative flex min-h-0 flex-1 flex-col md:flex-row">
        {view === 'list' ? (
          <div
            className={cn(
              'flex min-h-0 flex-col md:w-80 md:shrink-0 md:border-r md:border-border',
              selected ? 'hidden md:flex' : 'flex-1 md:flex-none'
            )}
          >
            <ManagedAgentOrganizationList
              agents={directory.visible}
              selectedId={selected?.id ?? null}
              onSelect={setSelectedId}
              profilesAvailable={!!governance.snapshot}
              loading={registry.registryLoading}
            />
          </div>
        ) : null}
        {view === 'graph' && directory.scope === 'all' ? (
          <ManagedAgentStructureCanvas />
        ) : view === 'graph' ? (
          <ManagedAgentOrganizationWorkspace
            key={`${scopeValue(directory.scope)}:${directory.query}`}
            agents={directory.visible}
            onSelect={setSelectedId}
            scope={directory.scope}
            query={directory.query}
            governance={governance}
            instances={managedInstances}
            onEditingChange={directory.setOrganizationEditing}
          />
        ) : null}
        <ScrollArea
          className={cn(
            'min-h-0 min-w-0 flex-1',
            view === 'list' && !selected && 'hidden md:block',
            view === 'graph' &&
              (selected
                ? 'absolute inset-0 z-10 border-l border-border bg-background lg:static lg:w-96 lg:flex-none'
                : 'hidden')
          )}
        >
          {selected ? (
            <div key={selected.id} data-organization-selected-agent={selected.id}>
              {(view === 'graph' || view === 'list') && (
                <div
                  className={cn(
                    'flex justify-end border-b border-border px-3 py-2',
                    view === 'list' && 'md:hidden'
                  )}
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedId(null)}
                  >
                    {orgCopy('close')}
                  </Button>
                </div>
              )}
              {directory.outside && (
                <p role="status" className="px-5 pt-3 text-xs text-muted-foreground">
                  {orgCopy('outside')}
                </p>
              )}
              <ManagedAgentDirectoryIdentity
                key="identity"
                instance={selected}
                snapshot={governance.snapshot}
              />
              <details className="border-t border-border" data-agent-directory-advanced-toggle>
                <summary className="cursor-pointer px-5 py-3 text-sm text-muted-foreground">
                  {structureCopy('advanced')}
                </summary>
                <ManagedAgentDirectoryAdvanced key="advanced" instance={selected} />
                <ManagedAgentProfileEditor
                  key="profile"
                  agentId={selected.id}
                  system={selected.system}
                />
                <ManagedAgentOrganizationProfileRelations
                  key="relationships"
                  agentId={selected.id}
                  instances={managedInstances}
                  snapshot={governance.snapshot}
                  scope={directory.scope}
                  disabled={directory.organizationEditing}
                  onViewProject={(projectId) => {
                    directory.setQuery('')
                    directory.setScope(projectId === null ? 'unassigned' : { projectId })
                    directory.setView('graph')
                  }}
                />
              </details>
            </div>
          ) : (
            <p className="p-5 text-sm text-muted-foreground">{copy('directorySelect')}</p>
          )}
        </ScrollArea>
      </div>
    </div>
  )
}
