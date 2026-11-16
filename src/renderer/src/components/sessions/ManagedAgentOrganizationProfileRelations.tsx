import { Button } from '@/components/ui/button'
import { organizationEditCopy as copy } from '@/i18n/managed-agent-organization-edit-copy'
import { organizationCopy } from '@/i18n/managed-agent-organization-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { OrganizationScope } from './managed-agent-organization-projection'

export function ManagedAgentOrganizationProfileRelations({
  agentId,
  instances,
  snapshot,
  scope,
  onViewProject,
  disabled
}: {
  agentId: string
  instances: readonly ManagedAgentInstance[]
  snapshot: ManagedAgentDirectorySnapshot | null
  scope: OrganizationScope
  onViewProject: (projectId: string | null) => void
  disabled: boolean
}) {
  const names = new Map(instances.map((instance) => [instance.id, instance.displayName]))
  const views =
    snapshot?.organizationViews?.filter(
      (view) =>
        (scope === 'all' ||
          (scope === 'unassigned'
            ? view.projectId === null
            : view.projectId === scope.projectId)) &&
        view.relations.some(
          (relation) => relation.sourceAgentId === agentId || relation.targetAgentId === agentId
        )
    ) ?? []
  return (
    <section className="grid gap-3 border-t border-border p-5" data-organization-profile-relations>
      <h2 className="text-sm font-medium">{copy('relations')}</h2>
      <p className="text-xs text-muted-foreground">{copy('relationHelp')}</p>
      {!views.length && <p className="text-sm text-muted-foreground">{copy('noRelations')}</p>}
      {views.map((view) => (
        <div key={view.projectId ?? 'unassigned'} className="grid gap-2">
          <p className="text-xs text-muted-foreground">
            {view.projectId === null
              ? organizationCopy('unassigned')
              : (snapshot?.projects.find((project) => project.id === view.projectId)?.displayName ??
                organizationCopy('unavailableProject'))}
          </p>
          {view.relations
            .filter(
              (relation) => relation.sourceAgentId === agentId || relation.targetAgentId === agentId
            )
            .map((relation) => (
              <p key={relation.id} className="text-sm" data-profile-relation={relation.id}>
                {names.get(relation.sourceAgentId) ?? copy('unavailableAgent')}{' '}
                {copy(relation.kind === 'reports-to' ? 'reportsTo' : 'collaboration')}{' '}
                {names.get(relation.targetAgentId) ?? copy('unavailableAgent')}
                {!relation.active && (
                  <span className="block text-xs text-muted-foreground">{copy('retired')}</span>
                )}
              </p>
            ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => onViewProject(view.projectId)}
          >
            {organizationCopy('graph')}
          </Button>
        </div>
      ))}
    </section>
  )
}
