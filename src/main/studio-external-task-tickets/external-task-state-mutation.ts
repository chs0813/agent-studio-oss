import type { StudioExternalWritebackAttempt } from '../../shared/studio-external-task-writeback'
import type { Store } from '../persistence'
import { externalTaskSourceScope } from './external-task-source-scope'
import { getLocalProjectWorktreeGitOptions } from '../project-runtime-git-options'
import { updateIssue as githubIssue } from '../github/issue-update'
import { updatePRState } from '../github/client/update/pr-state'
import { updateIssue as gitlabIssue } from '../gitlab/issue-update'
import { closeMR, reopenMR } from '../gitlab/merge-request-state-mutations'
import { updateIssue as jiraIssue } from '../jira/jira-issue-mutations'
import { updateIssue as linearIssue } from '../linear/linear-issue-mutations'

export async function mutateExternalTaskState(
  store: Store,
  attempt: StudioExternalWritebackAttempt
): Promise<{ accepted: boolean }> {
  if (attempt.intent.kind !== 'set_state') {
    throw new Error('studio_external_writeback_action_unsupported')
  }
  const context = attempt.source.context
  const state = attempt.intent.stateId
  const identity = context.providerIdentity
  if (!identity || identity.provider !== context.provider) {
    throw new Error('studio_external_task_provider_identity_required')
  }
  if (identity.provider === 'jira') {
    if (context.hostId !== 'local' || !identity.siteId) {
      throw new Error('studio_external_task_runtime_owner_required')
    }
    return {
      accepted: (await jiraIssue(attempt.source.item.id, { transitionId: state }, identity.siteId))
        .ok
    }
  }
  if (identity.provider === 'linear') {
    if (context.hostId !== 'local' || !identity.workspaceId) {
      throw new Error('studio_external_task_runtime_owner_required')
    }
    return {
      accepted: (
        await linearIssue(attempt.source.item.id, { stateId: state }, identity.workspaceId)
      ).ok
    }
  }
  const { repo } = externalTaskSourceScope(store, context)
  const options = getLocalProjectWorktreeGitOptions(store, repo)
  if (state !== 'open' && state !== 'closed') {
    throw new Error('studio_external_writeback_state_unavailable')
  }
  if (identity.provider === 'github') {
    const target = {
      owner: identity.owner,
      repo: identity.repo,
      ...(identity.host ? { host: identity.host } : {})
    }
    return {
      accepted: (attempt.source.item.kind === 'issue'
        ? await githubIssue(
            repo.path,
            Number(attempt.source.item.id),
            { state },
            repo.connectionId,
            options,
            target
          )
        : await updatePRState(
            repo.path,
            Number(attempt.source.item.id),
            { state },
            repo.connectionId,
            target,
            options
          )
      ).ok
    }
  }
  if (!identity.webUrl || !identity.namespace || !identity.project) {
    throw new Error('studio_external_task_provider_identity_required')
  }
  const target = {
    host: new URL(identity.webUrl).host,
    path: `${identity.namespace}/${identity.project}`
  }
  if (attempt.source.item.kind === 'issue') {
    return {
      accepted: (
        await gitlabIssue(
          repo.path,
          Number(attempt.source.item.id),
          { state: state === 'open' ? 'opened' : 'closed' },
          repo.issueSourcePreference,
          repo.connectionId,
          target,
          options
        )
      ).ok
    }
  }
  return {
    accepted: (
      await (state === 'closed' ? closeMR : reopenMR)(
        repo.path,
        Number(attempt.source.item.id),
        repo.issueSourcePreference,
        repo.connectionId,
        target,
        options
      )
    ).ok
  }
}
