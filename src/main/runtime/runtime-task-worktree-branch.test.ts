import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveRuntimeLocalWorktreeCreateCandidate } from './runtime-local-worktree-create-candidate'

const directories: string[] = []
afterEach(() => {
  for (const path of directories.splice(0)) {
    rmSync(path, { recursive: true, force: true })
  }
})
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'studio-task-branch-'))
  directories.push(root)
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' })
  git('init')
  git('symbolic-ref', 'HEAD', 'refs/heads/main')
  git(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.test',
    'commit',
    '--allow-empty',
    '-m',
    'initial'
  )
  const branch = 'codex/studio-task-exact'
  git('worktree', 'add', '-b', branch, join(root, 'first'))
  const pathSettings = { workspaceDir: join(root, 'workspaces'), nestWorkspaces: false }
  const input = {
    request: { repoSelector: 'repo', name: 'task', branchNameOverride: branch },
    repo: { id: 'repo', displayName: 'Repo', badgeColor: '#9966ea', path: root, addedAt: 1 },
    settings: { ...pathSettings, branchPrefix: '' },
    worktreePathSettings: pathSettings,
    workspaceRoot: pathSettings.workspaceDir,
    username: 'test',
    baseBranch: 'main',
    localWorktreeGitOptions: {},
    localWorktreeGitOptionArgs: []
  } satisfies Parameters<typeof resolveRuntimeLocalWorktreeCreateCandidate>[0]
  return { input, git }
}
describe('task worktree exact-branch allocation on real Git', () => {
  it('keeps normal interactive suffix fallback but forbids a second task branch', async () => {
    const f = fixture()
    const normal = await resolveRuntimeLocalWorktreeCreateCandidate(f.input)
    expect(normal.branchName).not.toBe(f.input.request.branchNameOverride)
    await expect(
      resolveRuntimeLocalWorktreeCreateCandidate({
        ...f.input,
        request: { ...f.input.request, branchNameConflictPolicy: 'error' }
      })
    ).rejects.toThrow()
    expect(f.git('worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(2)
  })
})
