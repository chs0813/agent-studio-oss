import type { StudioExternalWritebackAttempt } from '../../shared/studio-external-task-writeback'
import type { Store } from '../persistence'
import { externalTaskSourceScope } from './external-task-source-scope'
import { getLocalProjectWorktreeGitOptions } from '../project-runtime-git-options'
import { addIssueComment as githubComment } from '../github/issue-comment'
import { addIssueComment as gitlabComment } from '../gitlab/issues'
import { addMRComment } from '../gitlab/client'
import { addIssueComment as jiraComment } from '../jira/jira-issue-mutations'
import type { RuntimeLinearCommentCommands } from '../runtime/runtime-linear-comment-commands'

export async function mutateExternalTaskComment(
  store: Store,
  attempt: StudioExternalWritebackAttempt,
  linear: Pick<RuntimeLinearCommentCommands, 'linearIssueAddComment'> | null
) {
  const context = attempt.source.context
  const identity = context.providerIdentity
  if (!identity || identity.provider !== context.provider) {
    throw new Error('studio_external_task_provider_identity_required')
  }
  if (identity.provider === 'jira') {
    if (context.hostId !== 'local' || !identity.siteId) {
      throw new Error('studio_external_task_runtime_owner_required')
    }
    await jiraComment(attempt.source.item.id, attempt.body, identity.siteId)
    return
  }
  if (identity.provider === 'linear') {
    if (context.hostId !== 'local' || !identity.workspaceId || !linear) {
      throw new Error('studio_external_task_runtime_owner_required')
    }
    await linear.linearIssueAddComment({
      input: attempt.source.item.id,
      workspaceId: identity.workspaceId,
      body: attempt.body,
      writeId: attempt.action.attemptId
    })
    return
  }
  const { repo } = externalTaskSourceScope(store, context)
  if (attempt.intent.kind !== 'comment') {
    throw new Error('studio_external_writeback_action_unsupported')
  }
  const options = getLocalProjectWorktreeGitOptions(store, repo)
  switch (identity.provider) {
    case 'github':
      await githubComment(
        repo.path,
        Number(attempt.source.item.id),
        attempt.body,
        repo.connectionId,
        {
          owner: identity.owner,
          repo: identity.repo,
          ...(identity.host ? { host: identity.host } : {})
        },
        options
      )
      return
    case 'gitlab': {
      if (!identity.webUrl || !identity.namespace || !identity.project) {
        throw new Error('studio_external_task_provider_identity_required')
      }
      const project = {
        host: new URL(identity.webUrl).host,
        path: `${identity.namespace}/${identity.project}`
      }
      await (attempt.source.item.kind === 'issue'
        ? gitlabComment(
            repo.path,
            Number(attempt.source.item.id),
            attempt.body,
            repo.issueSourcePreference,
            repo.connectionId,
            project,
            options
          )
        : addMRComment(
            repo.path,
            Number(attempt.source.item.id),
            attempt.body,
            repo.issueSourcePreference,
            repo.connectionId,
            project,
            options
          ))
    }
  }
}
