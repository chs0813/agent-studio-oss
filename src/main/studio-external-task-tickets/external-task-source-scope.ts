import { projectHostSetupProjectionFromRepos } from '../../shared/project-host-setup-projection'
import { getRepoExecutionHostId } from '../../shared/execution-host'
import type { TaskSourceContext } from '../../shared/task-source-context'
import type { Store } from '../persistence'

export type ExternalTaskSourceStore = Pick<
  Store,
  'getProjects' | 'getRepos' | 'getProjectHostSetups'
>
/** The registered project/repo and execution host own source access, not renderer paths. */
export function externalTaskSourceScope(
  store: ExternalTaskSourceStore,
  context: TaskSourceContext
) {
  const repo = store.getRepos().find((r) => r.id === context.repoId)
  if (!repo) {
    throw new Error('studio_external_task_unregistered_source')
  }
  if (getRepoExecutionHostId(repo) !== context.hostId) {
    throw new Error('studio_external_task_host_mismatch')
  }
  if (context.projectHostSetupId) {
    const setup = [
      ...store.getProjectHostSetups(),
      ...projectHostSetupProjectionFromRepos([repo]).setups
    ].find((s) => s.id === context.projectHostSetupId)
    if (
      !setup ||
      setup.projectId !== context.projectId ||
      setup.repoId !== repo.id ||
      setup.hostId !== context.hostId ||
      setup.setupState !== 'ready'
    ) {
      throw new Error('studio_external_task_setup_mismatch')
    }
  }
  if (!context.providerIdentity || context.providerIdentity.provider !== context.provider) {
    throw new Error('studio_external_task_provider_identity_required')
  }
  if (context.hostId.startsWith('runtime:')) {
    throw new Error('studio_external_task_runtime_owner_required')
  }
  const projects = [...store.getProjects(), ...projectHostSetupProjectionFromRepos([repo]).projects]
  if (!projects.some((p) => p.id === context.projectId && p.sourceRepoIds.includes(repo.id))) {
    throw new Error('studio_external_task_source_project_changed')
  }
  return { repo, identity: context.providerIdentity }
}
