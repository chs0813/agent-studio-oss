import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { vi } from 'vitest'
import type { workflowRunsFixture } from './studio-workflow-runs.fixture'
import type { RuntimeManagedWorktreeCreateArgs } from '../runtime/runtime-managed-worktree-create-types'
import { studioTicketProjectWorkspaceOwner } from '../studio-workspaces/studio-ticket-project-workspace-owner'
import { StudioTicketWorkspaces } from '../studio-workspaces/studio-ticket-workspaces'

export function installWorkflowProjectRouting(f: ReturnType<typeof workflowRunsFixture>) {
  const repoId = 'project-repo'
  const projectId = 'registered-project'
  const taskPath = join(f.cwd, 'task')
  const collabPath = join(f.cwd, 'collaboration')
  mkdirSync(taskPath)
  mkdirSync(collabPath)
  f.repos.push({
    id: repoId,
    path: f.cwd,
    displayName: 'Repository',
    badgeColor: 'blue',
    addedAt: 1
  })
  f.projects.push({
    id: projectId,
    displayName: 'Registered project',
    badgeColor: 'blue',
    sourceRepoIds: [repoId],
    createdAt: 1,
    updatedAt: 1
  })
  const baseId = `${repoId}::${f.cwd}`
  const views = new Map<
    string,
    { id: string; path: string; hostId: string; repoId: string; branch: string }
  >()
  views.set(baseId, { id: baseId, path: f.cwd, hostId: 'local', repoId, branch: 'main' })
  const rows: { id: string; repoId: string; branch: string; comment: string }[] = []
  const create = vi.fn(async (request: RuntimeManagedWorktreeCreateArgs) => {
    if (!request.branchNameOverride || !request.comment) {
      throw new Error('missing original task allocation')
    }
    const row = {
      id: `${repoId}::${taskPath}`,
      repoId,
      branch: request.branchNameOverride,
      comment: request.comment
    }
    rows.push(row)
    views.set(row.id, { ...row, path: taskPath, hostId: 'local' })
    return { worktree: row }
  })
  const execution = studioTicketProjectWorkspaceOwner(f.agents, {
    showManagedTerminalWorkspace: async (selector) => {
      const id = selector.startsWith('id:') ? selector.slice(3) : selector
      const view = views.get(id)
      if (!view) {
        throw new Error('original_workspace_unavailable')
      }
      return { ...view }
    },
    createManagedWorktree: create,
    listDetectedManagedWorktrees: async () => ({ repoId, authoritative: true, worktrees: rows }),
    waitForManagedWorktreeSetup: async () => {}
  })
  if (!execution) {
    throw new Error('original project workspace owner unavailable')
  }
  f.nativeDependencies.verifyExecutionWorkspace = execution.verify.bind(execution)
  f.tickets.projectSource = f.agents
  let collaboration:
    | {
        id: string
        folderPath: string
        studioOwner: { kind: 'collaboration'; id: string }
        studioSetup: 'ready'
        isArchived: boolean
      }
    | undefined
  f.tickets.workspaces = new StudioTicketWorkspaces({
    store: f.kernel.tickets,
    hosts: () => ['local'],
    directories: () => ({
      ensure: async (ticket) => {
        collaboration = {
          id: 'collaboration',
          folderPath: collabPath,
          studioOwner: { kind: 'collaboration', id: ticket.ticketId },
          studioSetup: 'ready',
          isArchived: false
        }
        return collaboration
      },
      get: () => collaboration,
      archive: () => {}
    }),
    canArchive: async () => false,
    resume: () => {
      f.tickets.dispatchWaiting()
    },
    execution
  })
  return {
    create,
    taskPath,
    projectRef: { projectId, repoId, baseRef: 'main', workspaceMode: 'isolated_worktree' as const },
    setTaskHost: (hostId: string) => {
      const id = `${repoId}::${taskPath}`
      const view = views.get(id)
      if (!view) {
        throw new Error('missing original task workspace')
      }
      views.set(id, { ...view, hostId })
    }
  }
}
