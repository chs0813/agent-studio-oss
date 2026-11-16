import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { translateProjectExtension as copy } from '@/i18n/project-extension-copy'
import { organizationCopy as orgCopy } from '@/i18n/managed-agent-organization-copy'
import { scopeFromValue, scopeValue } from './managed-agent-organization-projection'
import { useManagedAgentDirectory } from './managed-agent-directory-context'

/** Search, project and refresh for the contacts and the org chart, at the top of the main area. */
export function ManagedAgentDirectoryFilters(): React.JSX.Element | null {
  const directory = useManagedAgentDirectory()
  if (!directory) {
    return null
  }
  const { governance, registry, query, setQuery, scope, setScope } = directory
  const editing = directory.organizationEditing
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2">
      <Input
        aria-label={copy('directorySearch')}
        placeholder={orgCopy('search')}
        value={query}
        disabled={editing}
        onChange={(event) => setQuery(event.target.value)}
        className="h-9 min-w-0 flex-1 basis-40 md:max-w-80"
      />
      <select
        aria-label={orgCopy('project')}
        data-organization-project-filter
        value={scopeValue(scope)}
        disabled={!governance.snapshot || editing}
        onChange={(event) => setScope(scopeFromValue(event.target.value))}
        className="h-9 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-sm"
      >
        <option value="all">{orgCopy('all')}</option>
        <option value="unassigned">{orgCopy('unassigned')}</option>
        {directory.projectOptions.map((project) => (
          <option key={project.id} value={`project:${project.id}`}>
            {project.unavailable
              ? `${orgCopy('unavailableProject')}: ${project.displayName}`
              : project.displayName}
          </option>
        ))}
      </select>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="size-8 shrink-0 p-0"
        aria-label={orgCopy('refresh')}
        title={orgCopy('refresh')}
        disabled={governance.loading || registry.registryLoading || editing}
        onClick={() => void Promise.all([governance.reload(), registry.reloadRegistry()])}
      >
        <RefreshCw className="size-3.5" />
      </Button>
      <span className="text-xs text-muted-foreground" data-organization-visible-count>
        {directory.visible.length} {orgCopy('count')}
      </span>
    </div>
  )
}
