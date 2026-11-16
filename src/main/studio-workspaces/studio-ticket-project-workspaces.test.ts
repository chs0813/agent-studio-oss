import { mkdtempSync, mkdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { StudioTicketSchema } from '../../shared/studio-ticket'
import type { RuntimeManagedWorktreeCreateArgs } from '../runtime/runtime-managed-worktree-create-types'
import { StudioTicketProjectWorkspaces } from './studio-ticket-project-workspaces'

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const close of cleanups.splice(0)) {
    close()
  }
})
function fixture(hostId = 'local', mode: 'reuse' | 'isolated_worktree' = 'isolated_worktree') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-ticket-project-')))
  cleanups.push(() => rmSync(root, { recursive: true, force: true }))
  const basePath = hostId === 'local' ? join(root, 'source') : '/srv/registered-source'
  const taskPath = hostId === 'local' ? join(root, 'task') : '/srv/owned-task'
  if (hostId === 'local') {
    mkdirSync(basePath)
    mkdirSync(taskPath)
  }
  const baseId = `repo::${basePath}`
  const agent: ManagedAgentInstance = {
    id: 'eng',
    system: 'codex',
    displayName: 'Engineer',
    workspaceId: baseId,
    workspacePath: basePath,
    createdAt: '2026-11-01T00:00:00.000Z',
    lastOpenedAt: null,
    tabId: null
  }
  const ticket = StudioTicketSchema.parse({
    schemaVersion: 1,
    ticketId: 'project-ticket',
    kind: 'work',
    parentTicketId: null,
    title: 'Scoped work',
    goal: 'Goal',
    acceptance: 'Done',
    priority: 'normal',
    department: 'Dev',
    unitId: 'dev',
    projectId: null,
    projectRef: {
      projectId: 'registered-project',
      repoId: 'repo',
      baseRef: 'main',
      workspaceMode: mode
    },
    requester: { kind: 'operator' },
    source: { kind: 'user' },
    status: 'waiting',
    waitingReason: null,
    returns: 0,
    dispatch: null,
    report: null,
    reviewNote: null,
    taskContractIds: [],
    createdAt: agent.createdAt,
    updatedAt: agent.createdAt
  })
  const reference = ticket.projectRef
  if (!reference) {
    throw new Error('missing project reference')
  }
  const views = new Map<
    string,
    { id: string; path: string; hostId: string; repoId: string; branch: string }
  >()
  views.set(baseId, { id: baseId, path: basePath, hostId, repoId: 'repo', branch: 'main' })
  const rows: { id: string; repoId: string; branch: string; comment: string }[] = []
  let knownHost: string | null = hostId
  let responseLost = false
  let authoritative = true
  const query = vi.fn(async (id: string) => {
    const view = views.get(id)
    if (!view) {
      throw new Error('original_workspace_missing')
    }
    return { ...view }
  })
  const wait = vi.fn(async (_id: string) => {})
  const create = vi.fn(async (request: RuntimeManagedWorktreeCreateArgs) => {
    if (!request.branchNameOverride || !request.comment) {
      throw new Error('missing original allocation identity')
    }
    const row = {
      id: `repo::${taskPath}`,
      repoId: 'repo',
      branch: request.branchNameOverride,
      comment: request.comment
    }
    rows.push(row)
    views.set(row.id, { ...row, path: taskPath, hostId })
    if (responseLost) {
      throw new Error('creation_response_lost')
    }
    return { worktree: row }
  })
  const list = vi.fn(async () => ({ authoritative, repoId: 'repo', worktrees: rows }))
  const owner = new StudioTicketProjectWorkspaces({
    agents: () => [agent],
    project: () => ({ reference, repo: { id: 'repo', path: basePath } }),
    host: () => knownHost,
    query,
    wait,
    createManagedWorktree: create,
    listDetectedManagedWorktrees: list
  })
  return {
    owner,
    ticket,
    agent,
    baseId,
    basePath,
    taskPath,
    query,
    wait,
    create,
    list,
    views,
    unknown: () => {
      knownHost = null
    },
    loseResponse: () => {
      responseLost = true
    },
    incompleteCatalog: () => {
      authoritative = false
    }
  }
}

it('reuses the actual resident folder without changing the Agent or creating a worktree', async () => {
  const f = fixture('local', 'reuse')
  f.agent.workspaceId = 'folder:resident'
  const base = f.views.get(f.baseId)
  if (!base) {
    throw new Error('missing source workspace')
  }
  f.views.set(f.agent.workspaceId, { ...base, id: f.agent.workspaceId })
  const ref = await f.owner.prepare(f.ticket, f.agent.id)
  expect(ref).toMatchObject({
    workspaceId: 'folder:resident',
    workspacePath: f.basePath,
    execution: { agentId: 'eng', projectId: 'registered-project', repoId: 'repo', mode: 'reuse' }
  })
  expect(f.owner.ready({ ...f.ticket, workspaces: [ref] }, f.agent.id)).toBe(true)
  expect(f.create).not.toHaveBeenCalled()
})

it('recovers the exact original worktree after a lost creation response and replays without a replacement', async () => {
  const f = fixture()
  f.loseResponse()
  const ref = await f.owner.prepare(f.ticket, f.agent.id)
  expect(ref.workspacePath).toBe(f.taskPath)
  expect(f.agent.workspaceId).toBe(f.baseId)
  expect(await f.owner.prepare(f.ticket, f.agent.id)).toEqual(ref)
  expect(f.create).toHaveBeenCalledOnce()
  expect(f.create.mock.calls[0]?.[0]).toMatchObject({
    repoSelector: 'repo',
    baseBranch: 'main',
    activate: false,
    branchNameConflictPolicy: 'error'
  })
})

it('uses the original SSH owner path without resolving it on the local filesystem', async () => {
  const f = fixture('ssh:remote')
  const ref = await f.owner.prepare(f.ticket, f.agent.id)
  expect(ref).toMatchObject({ hostId: 'ssh:remote', workspacePath: '/srv/owned-task' })
  expect(f.owner.ready({ ...f.ticket, workspaces: [ref] }, f.agent.id)).toBe(true)
})

it('blocks unknown hosts and incomplete original catalogs before creating a branch', async () => {
  const unknown = fixture()
  unknown.unknown()
  await expect(unknown.owner.prepare(unknown.ticket, 'eng')).rejects.toThrow(
    'studio_ticket_workspace_host_unverifiable'
  )
  expect(unknown.query).not.toHaveBeenCalled()
  const incomplete = fixture()
  incomplete.incompleteCatalog()
  await expect(incomplete.owner.prepare(incomplete.ticket, 'eng')).rejects.toThrow(
    'studio_ticket_workspace_catalog_incomplete'
  )
  expect(incomplete.create).not.toHaveBeenCalled()
})

it('blocks host drift after setup instead of binding another execution host', async () => {
  const f = fixture()
  f.wait.mockImplementationOnce(async (id) => {
    const row = f.views.get(id)
    if (row) {
      f.views.set(id, { ...row, hostId: 'ssh:other' })
    }
  })
  await expect(f.owner.prepare(f.ticket, 'eng')).rejects.toThrow(
    'studio_ticket_workspace_binding_unverifiable'
  )
  expect(f.create).toHaveBeenCalledOnce()
})
