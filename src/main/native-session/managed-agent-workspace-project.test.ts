import { describe, expect, it } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../shared/constants'
import type { Project, ProjectHostSetup } from '../../shared/project-types'
import type { Repo } from '../../shared/repo-types'
import { projectManagedAgentAccess } from '../ipc/managed-agent-access-projection'
import {
  managedAgentWorkspaceProject,
  type ManagedAgentWorkspaceProjectSource
} from './managed-agent-workspace-project'

const repo: Repo = {
  id: 'repo-a',
  path: '/work/app',
  displayName: 'App',
  badgeColor: '',
  addedAt: 0
}
const project: Project = {
  id: 'project-a',
  displayName: 'Execution project',
  badgeColor: '',
  sourceRepoIds: ['repo-a'],
  createdAt: 0,
  updatedAt: 0
}
const setup: ProjectHostSetup = {
  id: 'setup-a',
  projectId: project.id,
  hostId: 'local',
  repoId: repo.id,
  path: repo.path,
  displayName: 'Local setup',
  setupState: 'ready',
  setupMethod: 'legacy-repo',
  createdAt: 0,
  updatedAt: 0
}
const source: ManagedAgentWorkspaceProjectSource = {
  getRepos: () => [repo],
  getWorktreeMeta: () => undefined,
  getProjects: () => [project],
  getProjectHostSetups: () => [setup]
}

describe('managed Agent execution project ownership', () => {
  it.each(['repo-a::/work/app', 'worktree:repo-a::/work/app', 'repo-a::C:\\work\\app'])(
    'reads the host catalog for %s without matching or parsing the working path',
    (workspaceId) => {
      expect(managedAgentWorkspaceProject(workspaceId, source)).toEqual({
        id: project.id,
        displayName: project.displayName,
        hostSetupId: setup.id
      })
    }
  )
  it('selects the actual execution host when another host shares the same repo ID and path', () => {
    const remoteProject = { ...project, id: 'remote-project' }
    const remoteSetup = {
      ...setup,
      id: 'remote-setup',
      projectId: remoteProject.id,
      hostId: 'ssh:box' as const
    }
    expect(
      managedAgentWorkspaceProject('repo-a::/work/app', {
        ...source,
        getWorktreeMeta: () => ({ hostId: remoteSetup.hostId }),
        getProjects: () => [project, remoteProject],
        getProjectHostSetups: () => [setup, remoteSetup]
      })
    ).toEqual({
      id: remoteProject.id,
      displayName: project.displayName,
      hostSetupId: remoteSetup.id
    })
    expect(
      managedAgentWorkspaceProject('repo-a::/work/app', {
        ...source,
        getWorktreeMeta: () => ({ hostId: 'runtime:peer' })
      })
    ).toBeNull()
  })
  it('honors existing project and setup pins, but does not invent a project from stale pins', () => {
    const pinned = { projectId: project.id, projectHostSetupId: setup.id }
    expect(
      managedAgentWorkspaceProject('repo-a::/work/app', {
        ...source,
        getWorktreeMeta: () => pinned
      })
    ).toMatchObject({ id: project.id })
    for (const meta of [
      { ...pinned, projectId: 'missing' },
      { ...pinned, projectHostSetupId: 'missing' }
    ]) {
      expect(
        managedAgentWorkspaceProject('repo-a::/work/app', {
          ...source,
          getWorktreeMeta: () => meta
        })
      ).toBeNull()
    }
  })
  it('keeps conflicting, missing or disconnected ownership unconfirmed', () => {
    for (const override of [
      { getRepos: () => [] },
      { getProjects: () => [] },
      { getProjectHostSetups: () => [] },
      { getProjectHostSetups: () => [setup, { ...setup, id: 'rival' }] },
      { getRepos: () => [repo, { ...repo, executionHostId: 'ssh:box' as const }] }
    ]) {
      expect(
        managedAgentWorkspaceProject('repo-a::/work/app', { ...source, ...override })
      ).toBeNull()
    }
    expect(managedAgentWorkspaceProject('repo-a::/work/app')).toBeNull()
  })
  it.each([FLOATING_TERMINAL_WORKTREE_ID, 'folder:folder-a'])(
    'does not turn a floating workspace or folder group into an execution project: %s',
    (workspaceId) => expect(managedAgentWorkspaceProject(workspaceId, source)).toBeNull()
  )
  it('reads fresh owner state on refresh and keeps projection read-only', () => {
    let current = project
    const sources = { ...source, getProjects: () => [current] }
    const instance = {
      id: 'agent-a',
      displayName: '主控',
      system: 'codex' as const,
      workspaceId: 'repo-a::/work/app',
      workspacePath: '/different/configured/path',
      createdAt: '',
      lastOpenedAt: null,
      tabId: null
    }
    const read = () =>
      projectManagedAgentAccess([instance], {
        adapters: new Map(),
        workspaceSource: sources
      }).agents[0]
    expect(read().workspace?.project?.id).toBe(project.id)
    current = { ...project, displayName: 'Renamed owner' }
    expect(read().workspace?.project?.displayName).toBe('Renamed owner')
    expect(read().workspace?.path).toBe(instance.workspacePath)
    expect(read().rooms).toEqual([])
    expect(instance).toMatchObject({ displayName: '主控', workspaceId: 'repo-a::/work/app' })
  })
})
