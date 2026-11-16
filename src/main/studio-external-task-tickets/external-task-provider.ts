import type { StudioExternalTaskSourceSelector } from '../../shared/studio-external-task-ticket'
import type { Store } from '../persistence'
import { readExternalGitHubTask } from './external-task-github'
import { readExternalGitLabTask } from './external-task-gitlab'
import { readExternalIssueProvider } from './external-task-issue-providers'

export function readExternalTask(store: Store, source: StudioExternalTaskSourceSelector) {
  switch (source.context.provider) {
    case 'github':
      return readExternalGitHubTask(store, source)
    case 'gitlab':
      return readExternalGitLabTask(store, source)
    case 'jira':
    case 'linear':
      return readExternalIssueProvider(store, source)
  }
}
