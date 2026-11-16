import type {
  StudioExternalTaskSnapshot,
  StudioExternalTaskSourceSelector
} from '../../shared/studio-external-task-ticket'
import { areTaskProviderIdentitiesEqual } from '../../shared/task-provider-identity'
import { getWorkItemDetails } from '../github/work-item-details'
import {
  resolveIssueGitHubApiRepositorySource,
  resolveGitHubRepoExecution
} from '../github/github-api-repository'
import { getLocalProjectWorktreeGitOptions } from '../project-runtime-git-options'
import type { Store } from '../persistence'
import { externalTaskSourceScope } from './external-task-source-scope'

type Source = StudioExternalTaskSourceSelector
export async function readExternalGitHubTask(
  store: Store,
  source: Source
): Promise<StudioExternalTaskSnapshot> {
  const { repo, identity } = externalTaskSourceScope(store, source.context)
  if (identity.provider !== 'github') {
    throw new Error('studio_external_task_provider_mismatch')
  }
  if (!/^[1-9]\d*$/.test(source.item.id) || !Number.isSafeInteger(Number(source.item.id))) {
    throw new Error('studio_external_task_item_invalid')
  }
  const options = getLocalProjectWorktreeGitOptions(store, repo)
  const resolved =
    source.item.kind === 'issue'
      ? (
          await resolveIssueGitHubApiRepositorySource(
            repo.path,
            repo.issueSourcePreference,
            repo.connectionId,
            options
          )
        ).source
      : (await resolveGitHubRepoExecution(repo.path, undefined, repo.connectionId, options))
          .ownerRepo
  if (!resolved || !areTaskProviderIdentitiesEqual(identity, { provider: 'github', ...resolved })) {
    throw new Error('studio_external_task_provider_identity_changed')
  }
  const details = await getWorkItemDetails(
    repo.path,
    Number(source.item.id),
    source.item.kind === 'issue' ? 'issue' : 'pr',
    repo.connectionId,
    options,
    repo.issueSourcePreference
  )
  if (
    !details ||
    String(details.item.number) !== source.item.id ||
    details.item.type !== (source.item.kind === 'issue' ? 'issue' : 'pr')
  ) {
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
    stateId: details.item.state === 'draft' ? 'open' : details.item.state,
    stateOptions:
      details.item.state === 'merged'
        ? []
        : [
            { id: 'open', name: 'Open', resultStateId: 'open' },
            { id: 'closed', name: 'Closed', resultStateId: 'closed' }
          ],
    revision: details.item.updatedAt,
    labels: details.item.labels,
    comments: details.comments.map((c) => ({
      id: String(c.id),
      body: c.body,
      ...(c.url ? { url: c.url } : {})
    }))
  }
}
