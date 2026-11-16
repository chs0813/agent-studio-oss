import { listTransitions } from '../jira/jira-transition-queries'
import { getIssueByUuidForAgent } from '../linear/linear-issue-lookups'
import { getTeamStatesOrThrow } from '../linear/teams'
import type {
  StudioExternalTaskSnapshot,
  StudioExternalTaskSourceSelector
} from '../../shared/studio-external-task-ticket'
import { getIssue as getJiraIssue } from '../jira/jira-issue-read'
import { getIssueComments as getJiraComments } from '../jira/jira-issue-comments'
import { getClients as getJiraClients } from '../jira/client'
import { getIssue as getLinearIssue } from '../linear/linear-issue-lookups'
import { getIssueComments as getLinearComments } from '../linear/linear-issue-comments'
import type { Store } from '../persistence'

type Source = StudioExternalTaskSourceSelector
export async function readExternalIssueProvider(
  _store: Store,
  source: Source
): Promise<StudioExternalTaskSnapshot> {
  if (source.context.hostId !== 'local') {
    throw new Error('studio_external_task_runtime_owner_required')
  }
  const identity = source.context.providerIdentity
  if (!identity || identity.provider !== source.context.provider) {
    throw new Error('studio_external_task_provider_identity_required')
  }
  if (source.item.kind !== 'issue') {
    throw new Error('studio_external_task_item_unsupported')
  }
  if (identity.provider === 'jira') {
    if (!identity.siteId) {
      throw new Error('studio_external_task_provider_identity_required')
    }
    const site = getJiraClients(identity.siteId).find((c) => c.site.id === identity.siteId)?.site
    if (
      !site ||
      (identity.siteUrl && new URL(site.siteUrl).origin !== new URL(identity.siteUrl).origin)
    ) {
      throw new Error('studio_external_task_provider_identity_changed')
    }
    const item = await getJiraIssue(source.item.id, identity.siteId)
    if (
      !item ||
      item.key !== source.item.id ||
      item.siteId !== identity.siteId ||
      (identity.projectKey && item.project.key !== identity.projectKey)
    ) {
      throw new Error('studio_external_task_not_found')
    }
    return {
      source: {
        kind: 'external_issue',
        context: source.context,
        item: source.item,
        providerItemId: item.id,
        url: item.url
      },
      title: item.title,
      body: item.description ?? '',
      state: item.status.name,
      stateId: item.status.id,
      stateOptions: (await listTransitions(item.key, identity.siteId)).map((t) => ({
        id: t.id,
        name: t.name,
        resultStateId: t.to.id
      })),
      revision: item.updatedAt,
      labels: item.labels,
      comments: await getJiraComments(item.key, identity.siteId)
    }
  }
  if (identity.provider === 'linear') {
    if (!identity.workspaceId) {
      throw new Error('studio_external_task_provider_identity_required')
    }
    const item = await getLinearIssue(source.item.id, identity.workspaceId)
    if (
      !item ||
      item.id !== source.item.id ||
      item.workspaceId !== identity.workspaceId ||
      (identity.teamId && item.team.id !== identity.teamId)
    ) {
      throw new Error('studio_external_task_not_found')
    }
    return {
      source: {
        kind: 'external_issue',
        context: source.context,
        item: source.item,
        providerItemId: item.id,
        url: item.url
      },
      title: item.title,
      body: item.description ?? '',
      state: item.state.name,
      stateId: (await getIssueByUuidForAgent(item.id, identity.workspaceId))?.state?.id,
      stateOptions: (await getTeamStatesOrThrow(item.team.id, identity.workspaceId)).map((s) => ({
        id: s.id,
        name: s.name,
        resultStateId: s.id
      })),
      revision: item.updatedAt,
      labels: item.labels,
      comments: await getLinearComments(item.id, identity.workspaceId)
    }
  }
  throw new Error('studio_external_task_provider_unsupported')
}
