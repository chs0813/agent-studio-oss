import { execFile } from 'node:child_process'
import { access, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from './helpers/orca-app'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'

const exec = promisify(execFile)
test.use({ orcaAppExtraEnv: { ORCA_BACKGROUND_LAUNCH: '1' } })

test('registers two permanent member worktrees through the original owner without opening a model session', async ({
  orcaPage,
  electronApp
}, info) => {
  test.setTimeout(180_000)
  const repository = info.outputPath('repository')
  const root = info.outputPath('member-root')
  await mkdir(repository, { recursive: true })
  const git = (...args: string[]) => exec('git', ['-C', repository, ...args])
  await git('init')
  await git('checkout', '-B', 'main')
  await writeFile(
    join(repository, 'AGENTS.md'),
    '# D1 isolated fixture\nRead this repository before editing.\n'
  )
  await writeFile(join(repository, 'README.md'), '# Isolated member worktree fixture\n')
  await git('add', 'AGENTS.md', 'README.md')
  await git(
    '-c',
    'user.name=Studio Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-m',
    'Seed member workspace fixture'
  )
  await orcaPage.waitForFunction(() => window.__store?.getState().workspaceSessionReady === true)
  const source = await orcaPage.evaluate(
    async ({ path, root }) => {
      const added = await window.api.repos.add({ path })
      if ('error' in added) {
        throw new Error(added.error)
      }
      const settings = await window.api.settings.set({ studioWorkspaceRoots: { local: root } })
      window.__store?.setState({ settings })
      const store = window.__store?.getState()
      if (!store) {
        throw new Error('Store unavailable')
      }
      await store.fetchRepos()
      await window.__store?.getState().fetchWorktrees(added.repo.id)
      const worktree = window.__store?.getState().worktreesByRepo[added.repo.id]?.[0]
      if (!worktree) {
        throw new Error('Original repository worktree unavailable')
      }
      const api = window.api.managedAgents
      if (!api.saveStructure || !api.createWithProfile) {
        throw new Error('Profile creation unavailable')
      }
      const directory = await api.getDirectory()
      const rootUnit = directory.organizationUnits?.find(
        (unit) => unit.kind === 'group' && unit.parentId === null
      )
      const rootId = rootUnit?.id ?? 'd1-root'
      await api.saveStructure({
        expectedRevision: directory.revision,
        organizationUnits: [
          ...(directory.organizationUnits ?? []),
          ...(rootUnit
            ? []
            : [{ id: rootId, name: 'D1 organization', kind: 'group' as const, parentId: null }]),
          { id: 'd1-dev', name: 'Development', kind: 'department', parentId: rootId }
        ],
        roles: [
          ...directory.roles,
          ...['a', 'b'].map((key) => ({
            id: `d1-engineer-${key}`,
            name: `Engineer ${key}`,
            responsibilities: 'Read and edit the repository',
            organizationUnitId: 'd1-dev'
          }))
        ],
        structurePositions: directory.structurePositions ?? [],
        appointments: []
      })
      return { repoId: added.repo.id, workspaceId: worktree.id, workspacePath: worktree.path }
    },
    { path: repository, root }
  )
  const predictions = await orcaPage.evaluate(async (source) => {
    const api = window.api.managedAgents
    const previewWorkspace = api.previewWorkspace
    if (!previewWorkspace) {
      throw new Error('Main workspace preview unavailable')
    }
    const directory = await api.getDirectory()
    return Promise.all(
      ['a', 'b'].map((key) =>
        previewWorkspace({
          agentId: `managed-agent-d1-fixture-${key}`,
          displayName: `Engineer ${key}`,
          system: 'codex',
          workspaceId: source.workspaceId,
          mode: 'worktree',
          department: { kind: 'existing', unitId: 'd1-dev' },
          roleIds: [`d1-engineer-${key}`],
          repoId: source.repoId,
          expectedRevision: directory.revision
        })
      )
    )
  }, source)
  for (const prediction of predictions) {
    if (!prediction) {
      throw new Error('Main workspace preview unavailable')
    }
    await expect(access(prediction.workspacePath)).rejects.toThrow()
  }
  const agents: ManagedAgentInstance[] = []
  for (const key of ['a', 'b']) {
    agents.push(
      await orcaPage.evaluate(
        async ({ key, source }) => {
          const api = window.api.managedAgents
          if (!api.createWithProfile) {
            throw new Error('Main workspace owner unavailable')
          }
          const directory = await api.getDirectory()
          return api.createWithProfile({
            instance: {
              id: `managed-agent-d1-fixture-${key}`,
              system: 'codex',
              displayName: `Engineer ${key}`,
              workspaceId: source.workspaceId,
              workspacePath: source.workspacePath,
              createdAt: new Date().toISOString(),
              lastOpenedAt: null,
              tabId: null
            },
            expectedRevision: directory.revision,
            assignments: [
              { projectId: null, roleIds: [`d1-engineer-${key}`], responsibilities: '' }
            ],
            workspacePreparation: {
              kind: 'permanent-worktree',
              departmentId: 'd1-dev',
              repoId: source.repoId,
              baseRef: 'main'
            }
          })
        },
        { key, source }
      )
    )
  }
  const paths = agents.map((agent) => agent.workspacePath)
  expect(paths).toEqual(predictions.map((preview) => preview?.workspacePath))
  expect(paths[0]).not.toBe(paths[1])
  for (const [index, path] of paths.entries()) {
    if (!path) {
      throw new Error('Member path missing')
    }
    expect(path.startsWith(root)).toBe(true)
    expect(await readFile(join(path, 'AGENTS.md'), 'utf8')).toContain('D1 isolated fixture')
    await writeFile(join(path, `member-${index}.txt`), `member ${index}\n`)
  }
  const results = await Promise.all(
    paths.map(async (path) => {
      if (!path) {
        throw new Error('Member path missing')
      }
      const result = await exec('git', ['-C', path, 'rev-parse', '--show-toplevel'])
      expect(await realpath(result.stdout.trim())).toBe(await realpath(path))
      return (await exec('git', ['-C', path, 'status', '--short'])).stdout
    })
  )
  expect(results[0]).toContain('member-0.txt')
  expect(results[0]).not.toContain('member-1.txt')
  expect(results[1]).toContain('member-1.txt')
  expect(results[1]).not.toContain('member-0.txt')
  expect(
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((window) => !window.isVisible())
    )
  ).toBe(true)
  await writeFile(
    info.outputPath('member-workspaces.json'),
    `${JSON.stringify(
      {
        agents: agents.map((agent) => ({
          id: agent.id,
          workspaceId: agent.workspaceId,
          workspacePath: agent.workspacePath
        })),
        gitStatus: results,
        repositoryInstructionsRead: true,
        modelSessionsOpened: false
      },
      null,
      2
    )}\n`
  )
})
