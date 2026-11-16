import type { TaskSourceContext } from '../../../../shared/task-source-context'
import type { StudioExternalTaskImport } from '../../../../shared/studio-external-task-ticket'
export const externalSource: TaskSourceContext = {
  kind: 'task-source',
  provider: 'github',
  projectId: 'source-project',
  hostId: 'ssh:source-host',
  projectHostSetupId: 'source-setup',
  repoId: 'source-repo',
  accountLabel: 'source-account',
  providerIdentity: { provider: 'github', owner: 'original', repo: 'source', host: 'git.example' }
}
export const externalImport: StudioExternalTaskImport = {
  sourceContext: externalSource,
  item: { kind: 'issue', id: '42' },
  department: 'Development',
  projectRef: {
    projectId: 'target-project',
    repoId: 'target-repo',
    workspaceMode: 'isolated_worktree'
  },
  goal: 'Deliver fix',
  acceptance: 'Verified fix'
}
