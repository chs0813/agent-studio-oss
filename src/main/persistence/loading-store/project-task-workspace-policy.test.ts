import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Store } from '../../persistence'

const directories: string[] = []
const stores: Store[] = []
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.freezeWrites()
  }
  for (const path of directories.splice(0)) {
    rmSync(path, { recursive: true, force: true })
  }
})
describe('project task workspace policy uses the original on-disk Store', () => {
  it('persists, reloads and clears the policy without changing project identity', () => {
    const dir = mkdtempSync(join(tmpdir(), 'studio-project-policy-'))
    directories.push(dir)
    const dataFile = join(dir, 'data.json')
    const seed = new Store({ dataFile })
    stores.push(seed)
    seed.flushOrThrow()
    seed.freezeWrites()
    const initial = JSON.parse(readFileSync(dataFile, 'utf8'))
    writeFileSync(
      dataFile,
      JSON.stringify({
        ...initial,
        repos: [
          {
            id: 'repo',
            displayName: 'Repo',
            badgeColor: '#9966ea',
            path: dir,
            addedAt: 1,
            kind: 'folder',
            projectId: 'project',
            executionHostId: 'local'
          }
        ],
        projects: [
          {
            id: 'project',
            displayName: 'Project',
            badgeColor: '#9966ea',
            sourceRepoIds: ['repo'],
            createdAt: 1,
            updatedAt: 1
          }
        ],
        projectHostSetups: []
      })
    )
    const store = new Store({ dataFile })
    stores.push(store)
    expect(store.getProjects()).toHaveLength(1)
    const projectId = store.getProjects()[0]!.id
    const policy = {
      mode: 'isolated_worktree' as const,
      executorWorkspaceId: 'repo::base',
      baseBranch: 'main'
    }
    expect(
      store.updateProject(projectId, { taskWorkspacePolicy: policy })?.taskWorkspacePolicy
    ).toEqual(policy)
    store.flushOrThrow()
    const recovered = new Store({ dataFile })
    stores.push(recovered)
    expect(
      recovered.getProjects().find((project) => project.id === projectId)?.taskWorkspacePolicy
    ).toEqual(policy)
    expect(
      recovered.updateProject(projectId, { taskWorkspacePolicy: null })?.taskWorkspacePolicy
    ).toBeUndefined()
    recovered.flushOrThrow()
    const cleared = new Store({ dataFile })
    stores.push(cleared)
    expect(
      cleared.getProjects().find((project) => project.id === projectId)?.taskWorkspacePolicy
    ).toBeUndefined()
    expect(cleared.getProjects().map((project) => project.id)).toEqual([projectId])
  })
})
