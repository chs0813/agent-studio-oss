import { cn } from '@/lib/utils'
import { ScrollArea } from '@/components/ui/scroll-area'
import { organizationCopy as copy } from '@/i18n/managed-agent-organization-copy'
import { translateProjectExtension as projectCopy } from '@/i18n/project-extension-copy'
import { AGENT_SESSION_SYSTEM_LABELS } from './agent-session-systems'
import type { OrganizationAgent } from './managed-agent-organization-projection'
import { ManagedAgentDirectoryStatus } from './ManagedAgentDirectoryStatus'

/**
 * Project lines worth a row of their own. Why: an agent with a department post but no project
 * used to repeat that post as "unassigned · post", so every row read the same thing twice.
 */
function membershipSummary(
  memberships: OrganizationAgent['memberships'],
  profilesAvailable: boolean,
  hasAffiliation: boolean
): React.JSX.Element | null {
  if (!profilesAvailable) {
    return <span className="text-xs text-muted-foreground">{copy('profileUnknown')}</span>
  }
  const shown = hasAffiliation
    ? memberships.filter((entry) => entry.projectId !== null)
    : memberships
  if (shown.length === 0) {
    return null
  }
  return (
    <span className="line-clamp-2 text-xs text-muted-foreground">
      {shown
        .map(
          (entry) =>
            `${entry.projectId === null ? copy('unassigned') : `${entry.unavailable ? `${copy('unavailableProject')}: ` : ''}${entry.projectName}`} · ${entry.roleNames.join(' / ') || copy('noRole')}`
        )
        .join('; ')}
    </span>
  )
}

export function ManagedAgentOrganizationList({
  agents,
  selectedId,
  onSelect,
  profilesAvailable,
  loading
}: {
  agents: readonly OrganizationAgent[]
  selectedId: string | null
  onSelect: (id: string) => void
  profilesAvailable: boolean
  loading: boolean
}) {
  return (
    // Why it neither names nor sizes itself: the contacts view's own column carries both.
    <div className="flex min-h-0 flex-1 flex-col">
      <ScrollArea className="min-h-0 flex-1">
        <nav className="space-y-1 p-2" aria-label={copy('directory')}>
          {agents.map(({ instance, memberships, organizationAffiliations }) => (
            <button
              key={instance.id}
              type="button"
              data-directory-agent={instance.id}
              aria-label={`${instance.displayName} ${AGENT_SESSION_SYSTEM_LABELS[instance.system]}`}
              aria-current={selectedId === instance.id ? 'true' : undefined}
              onClick={() => onSelect(instance.id)}
              className={cn(
                'grid w-full gap-1 rounded-md px-3 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring',
                selectedId === instance.id && 'bg-accent'
              )}
            >
              <span className="break-words text-sm font-medium">{instance.displayName}</span>
              <span className="line-clamp-2 text-xs text-muted-foreground">
                {[
                  AGENT_SESSION_SYSTEM_LABELS[instance.system],
                  ...(organizationAffiliations ?? [])
                ].join(' · ')}
              </span>
              {membershipSummary(
                memberships,
                profilesAvailable,
                !!organizationAffiliations?.length
              )}
              <ManagedAgentDirectoryStatus instance={instance} />
            </button>
          ))}
          {agents.length === 0 && (
            <p className="p-3 text-sm text-muted-foreground">
              {loading ? projectCopy('loadingAgents') : copy('noMembers')}
            </p>
          )}
        </nav>
      </ScrollArea>
    </div>
  )
}
