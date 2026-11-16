import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { StudioTicketSchema, type StudioTicketWorkspace } from '../../shared/studio-ticket'
import { StudioTicketWorkspaces } from './studio-ticket-workspaces'
import { canRetireStudioTicketWorktree } from './studio-ticket-worktree-retirement'

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t'
    }
  })
}

function repoWithWorktree(): { repo: string; tree: string } {
  const repo = mkdtempSync(join(tmpdir(), 'studio-retire-'))
  git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'a')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'init')
  const tree = join(repo, '..', `${repo.split('/').pop()}-wt`)
  git(repo, 'worktree', 'add', '-q', '-b', 'codex/studio-ticket-x', tree)
  return { repo, tree }
}

const ref = (
  workspacePath: string,
  extra: Partial<StudioTicketWorkspace> = {},
  mode: 'reuse' | 'isolated_worktree' = 'isolated_worktree'
): StudioTicketWorkspace => ({
  hostId: 'local',
  workspaceId: 'repo-1::wt',
  workspacePath,
  execution: {
    agentId: 'a',
    projectId: 'p',
    repoId: 'repo-1',
    mode,
    baseRef: 'main'
  },
  ...extra
})

describe('canRetireStudioTicketWorktree', () => {
  it('allows a clean worktree whose work is merged into the base branch', async () => {
    const { repo, tree } = repoWithWorktree()
    writeFileSync(join(tree, 'b.txt'), 'b')
    git(tree, 'add', '.')
    git(tree, 'commit', '-qm', 'work')
    expect(await canRetireStudioTicketWorktree(ref(tree))).toBe(false)
    git(repo, 'merge', '-q', '--ff-only', 'codex/studio-ticket-x')
    expect(await canRetireStudioTicketWorktree(ref(tree))).toBe(true)
  })

  it('keeps worktrees with uncommitted or untracked changes', async () => {
    const { tree } = repoWithWorktree()
    writeFileSync(join(tree, 'new.txt'), 'x')
    expect(await canRetireStudioTicketWorktree(ref(tree))).toBe(false)
  })

  it('keeps reused workspaces, remote hosts and missing paths', async () => {
    const { tree } = repoWithWorktree()
    expect(await canRetireStudioTicketWorktree(ref(tree, {}, 'reuse'))).toBe(false)
    expect(await canRetireStudioTicketWorktree(ref(tree, { hostId: 'ssh:box' }))).toBe(false)
    expect(await canRetireStudioTicketWorktree(ref(join(tree, 'gone')))).toBe(false)
  })
})

describe('StudioTicketWorkspaces retirement', () => {
  function owner(input: { status: 'accepted' | 'delivered'; allowed: boolean; idle: boolean }) {
    const ticket = StudioTicketSchema.parse({
      schemaVersion: 1,
      ticketId: 'ticket-r',
      kind: 'work',
      parentTicketId: null,
      title: 'Retire',
      goal: 'g',
      acceptance: 'a',
      priority: 'normal',
      department: 'Development',
      unitId: null,
      projectId: null,
      requester: { kind: 'operator' },
      source: { kind: 'inspection', eventId: 'e' },
      status: input.status,
      waitingReason: null,
      returns: 0,
      dispatch: null,
      report: null,
      reviewNote: null,
      taskContractIds: [],
      workspaces: [ref('/wt')],
      createdAt: '2026-10-31T00:00:00.000Z',
      updatedAt: '2026-10-31T00:00:00.000Z'
    })
    const remove = vi.fn(async () => {})
    const workspaces = new StudioTicketWorkspaces({
      store: { list: () => [ticket], get: () => ticket, update: () => ticket },
      hosts: () => ['local'],
      directories: () => ({
        ensure: async () => {
          throw new Error('unused')
        },
        get: () => undefined,
        archive: () => {}
      }),
      canArchive: async () => input.idle,
      resume: () => {},
      retirement: { allowed: async () => input.allowed, remove }
    })
    return { workspaces, remove }
  }

  it('removes an accepted, merged, idle ticket worktree', async () => {
    const f = owner({ status: 'accepted', allowed: true, idle: true })
    await f.workspaces.reconcile()
    expect(f.remove).toHaveBeenCalledTimes(1)
  })

  it('keeps it while unmerged, busy or not yet accepted', async () => {
    for (const input of [
      { status: 'accepted' as const, allowed: false, idle: true },
      { status: 'accepted' as const, allowed: true, idle: false },
      { status: 'delivered' as const, allowed: true, idle: true }
    ]) {
      const f = owner(input)
      await f.workspaces.reconcile()
      expect(f.remove).not.toHaveBeenCalled()
    }
  })
})
