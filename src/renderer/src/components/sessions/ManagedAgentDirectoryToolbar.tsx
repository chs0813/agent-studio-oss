import { ContactRound, Plus } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { translateProjectExtension as copy } from '@/i18n/project-extension-copy'
import { organizationCopy as orgCopy } from '@/i18n/managed-agent-organization-copy'
import { structureCopy } from '@/i18n/managed-agent-structure-copy'
import { ManagedAgentNameNotice } from './ManagedAgentNameNotice'
import { ManagedAgentDirectoryCreation } from './ManagedAgentDirectoryCreation'
import { useManagedAgentDirectory } from './managed-agent-directory-context'

export function ManagedAgentDirectoryToolbar(): React.JSX.Element | null {
  const directory = useManagedAgentDirectory()
  if (!directory) {
    return null
  }
  const { registry, governance, setQuery, setScope, setSelectedId } = directory
  const { managedInstances, setManagedInstances, registryError, registryLoading } = registry

  return (
    <div
      className="shrink-0 border-b bg-background"
      data-agent-directory
      aria-label={copy('organization')}
    >
      <header className="flex h-12 shrink-0 items-center gap-2 px-3">
        <ContactRound className="size-5 shrink-0 text-muted-foreground" />
        <h1 className="min-w-0 flex-1 truncate text-sm font-semibold">{copy('organization')}</h1>
        {directory.view === 'graph' ? (
          <Button
            size="sm"
            variant="outline"
            disabled={
              directory.organizationEditing ||
              !governance.snapshot ||
              !window.api?.managedAgents?.saveStructure
            }
            onClick={() => {
              setScope('all')
              setSelectedId(null)
              directory.setStructureCreating(true)
            }}
          >
            <Plus className="size-4" />
            {structureCopy('newNode')}
          </Button>
        ) : (
          <ManagedAgentDirectoryCreation
            defaultSystem={directory.selected?.system ?? 'codex'}
            disabled={directory.organizationEditing || registryLoading}
            onInstancesChanged={setManagedInstances}
            onCreated={(instance) => {
              setQuery('')
              setScope('all')
              directory.setView('list')
              setSelectedId(instance.id)
              void governance.reload()
            }}
          />
        )}
      </header>
      <ManagedAgentNameNotice instances={managedInstances} error={registryError} />
      {governance.error && (
        <p role="status" className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
          {orgCopy('unavailable')}
        </p>
      )}
    </div>
  )
}
