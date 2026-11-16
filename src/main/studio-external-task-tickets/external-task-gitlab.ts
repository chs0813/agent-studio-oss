import type {
  StudioExternalTaskSnapshot,
  StudioExternalTaskSourceSelector
} from '../../shared/studio-external-task-ticket'
import { getWorkItemDetails } from '../gitlab/work-item-details'
import { getGlabKnownHosts, getProjectRef, resolveIssueSource } from '../gitlab/gl-utils'
import { getLocalProjectWorktreeGitOptions } from '../project-runtime-git-options'
import type { Store } from '../persistence'
import { externalTaskSourceScope } from './external-task-source-scope'

export async function readExternalGitLabTask(
  store: Store,
  source: StudioExternalTaskSourceSelector
): Promise<StudioExternalTaskSnapshot> {
  const { repo, identity } = externalTaskSourceScope(store, source.context)
  if (identity.provider !== 'gitlab') {
    throw new Error('studio_external_task_provider_mismatch')
  }
  if (!/^[1-9]\d*$/.test(source.item.id) || !Number.isSafeInteger(Number(source.item.id))) {
    throw new Error('studio_external_task_item_invalid')
  }
  const options = getLocalProjectWorktreeGitOptions(store, repo)
  const hosts = await getGlabKnownHosts(repo.connectionId, options)
  const resolved =
    source.item.kind === 'issue'
      ? (
          await resolveIssueSource(
            repo.path,
            repo.issueSourcePreference,
            hosts,
            repo.connectionId,
            options
          )
        ).source
      : await getProjectRef(repo.path, hosts, repo.connectionId, options)
  if (!resolved || !identity.webUrl || !identity.namespace || !identity.project) {
    throw new Error('studio_external_task_provider_identity_required')
  }
  const url = new URL(identity.webUrl)
  if (
    url.host.toLowerCase() !== resolved.host.toLowerCase() ||
    `${identity.namespace}/${identity.project}` !== resolved.path
  ) {
    throw new Error('studio_external_task_provider_identity_changed')
  }
  const details = await getWorkItemDetails(
    repo.path,
    Number(source.item.id),
    source.item.kind === 'issue' ? 'issue' : 'mr',
    repo.issueSourcePreference,
    repo.connectionId,
    resolved,
    options
  )
  if (!details || String(details.item.number) !== source.item.id) {
    throw new Error('studio_external_task_not_found')
  }
  return {
    source: {
      kind: 'external_issue',
      context: source.context,
      item: source.item,
      providerItemId: details.item.id,
      url: details.item.url
    },
    title: details.item.title,
    body: details.body,
    state: details.item.state,
    stateId: details.item.state === 'draft' ? 'opened' : details.item.state,
    stateOptions:
      details.item.state === 'merged' || details.item.state === 'locked'
        ? []
        : [
            { id: 'open', name: 'Open', resultStateId: 'opened' },
            { id: 'closed', name: 'Closed', resultStateId: 'closed' }
          ],
    revision: details.item.updatedAt,
    labels: details.item.labels,
    comments: details.comments.map((c) => ({ id: String(c.id), body: c.body, url: c.url }))
  }
}
