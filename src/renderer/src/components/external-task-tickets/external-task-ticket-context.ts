import {
  getTaskSourceCacheScope,
  type TaskSourceContext
} from '../../../../shared/task-source-context'
import type { StudioExternalTaskItem } from '../../../../shared/studio-external-task-ticket'
type SourceCandidate = Omit<Partial<TaskSourceContext>, 'hostId'> & { hostId?: string | null }
export function externalTaskSourceBlocker(
  source: SourceCandidate | null | undefined
): string | null {
  if (!source?.projectId || !source.hostId) {
    return 'source_context_incomplete'
  }
  const identity = source.providerIdentity
  if (!identity || identity.provider !== source.provider) {
    return 'source_identity_incomplete'
  }
  if (identity.provider === 'github' && (!source.repoId || !identity.owner || !identity.repo)) {
    return 'source_repository_incomplete'
  }
  if (
    identity.provider === 'gitlab' &&
    (!source.repoId || !identity.webUrl || !identity.namespace || !identity.project)
  ) {
    return 'source_repository_incomplete'
  }
  if (
    (identity.provider === 'linear' || identity.provider === 'jira') &&
    source.hostId.startsWith('ssh:')
  ) {
    return 'source_runtime_required'
  }
  if (identity.provider === 'linear' && !identity.workspaceId) {
    return 'source_workspace_incomplete'
  }
  if (identity.provider === 'jira' && !identity.siteId) {
    return 'source_site_incomplete'
  }
  return null
}
export function externalTaskTicketKey(selection: {
  sourceContext: TaskSourceContext
  item: StudioExternalTaskItem
}): string {
  return JSON.stringify([
    getTaskSourceCacheScope(selection.sourceContext),
    selection.item.kind,
    selection.item.id
  ])
}
