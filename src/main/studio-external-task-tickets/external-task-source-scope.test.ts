import { expect, it } from 'vitest'
import { externalTaskSourceScope } from './external-task-source-scope'
import { projectHostSetupProjectionFromRepos } from '../../shared/project-host-setup-projection'
import type { Repo } from '../../shared/repo-types'
const repo: Repo = {
  id: 'repo',
  path: '/same/path',
  displayName: 'Repo',
  badgeColor: 'blue',
  addedAt: 1,
  connectionId: 'ssh-one'
}
const projection = projectHostSetupProjectionFromRepos([repo])
const setup = projection.setups[0]
const context = {
  kind: 'task-source' as const,
  provider: 'github' as const,
  projectId: setup.projectId,
  hostId: setup.hostId,
  projectHostSetupId: setup.id,
  repoId: 'repo',
  providerIdentity: { provider: 'github' as const, owner: 'owner', repo: 'repo' }
}
const store = { getProjects: () => [], getRepos: () => [repo], getProjectHostSetups: () => [] }
it('accepts the original Tasks projection and retains the SSH execution owner', () => {
  const result = externalTaskSourceScope(store, context)
  expect(result.repo.connectionId).toBe('ssh-one')
})
it('rejects same-path sources from another host and unknown project/setup identities', () => {
  expect(() => externalTaskSourceScope(store, { ...context, hostId: 'local' })).toThrow(
    'studio_external_task_host_mismatch'
  )
  expect(() =>
    externalTaskSourceScope(store, { ...context, projectHostSetupId: 'invented' })
  ).toThrow('studio_external_task_setup_mismatch')
  expect(() =>
    externalTaskSourceScope(store, { ...context, projectId: 'invented', projectHostSetupId: null })
  ).toThrow('studio_external_task_source_project_changed')
})
