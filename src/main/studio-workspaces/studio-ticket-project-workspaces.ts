import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioTicket, StudioTicketWorkspace } from '../../shared/studio-ticket'
import type { StudioTicketProjectRef } from '../../shared/studio-ticket-work-fields'
import type { StudioTaskWorkspacePolicy } from '../../shared/studio-task-workspace-policy'
import { resolveStudioTaskWorkspacePolicy } from '../../shared/studio-task-workspace-policy'
import {
  getRepoMainWorktreeId,
  getRepoIdFromWorktreeId,
  worktreeIdsEqual
} from '../../shared/worktree/id'
import { parseWorkspaceKey } from '../../shared/workspace-scope'
import { normalizeRuntimePathForComparison } from '../../shared/cross-platform-path'
import { canonicalDirectory } from '../room-v2/room-v2-native-owner-paths'
import type { RuntimeManagedWorktreeCreateArgs } from '../runtime/runtime-managed-worktree-create-types'
import { allocateStudioTaskWorktree } from './studio-task-worktree-allocation'

const View = z.object({
  id: z.string(),
  path: z.string().min(1),
  hostId: z.string().min(1),
  repoId: z.string().optional(),
  branch: z.string().optional(),
  isArchived: z.boolean().optional()
})
export type StudioTicketProjectWorkspaceDependencies = {
  agents(): readonly ManagedAgentInstance[]
  project(ticket: StudioTicket): {
    reference: StudioTicketProjectRef
    repo: { id: string; path: string }
    policy?: StudioTaskWorkspacePolicy
  }
  host(workspaceId: string): string | null
  query(workspaceId: string): Promise<unknown>
  wait(workspaceId: string): Promise<void>
  createManagedWorktree?: (request: RuntimeManagedWorktreeCreateArgs) => Promise<unknown>
  listDetectedManagedWorktrees?: (
    selector: string,
    connectionId?: string | null,
    defaults?: boolean
  ) => Promise<unknown>
}

/** Routes a ticket through original runtime/catalog operations; it owns no workspace database. */
export class StudioTicketProjectWorkspaces {
  constructor(private readonly deps: StudioTicketProjectWorkspaceDependencies) {}

  private context(ticket: StudioTicket, agentId: string) {
    const agent = this.deps.agents().find((row) => row.id === agentId && !row.disabled)
    if (!agent) {
      throw new Error('studio_ticket_assignee_unavailable')
    }
    const hostId = this.deps.host(agent.workspaceId)
    if (!hostId) {
      throw new Error('studio_ticket_workspace_host_unverifiable')
    }
    const project = this.deps.project(ticket)
    const selection = resolveStudioTaskWorkspacePolicy(
      { workspaceMode: project.reference.workspaceMode, baseBranch: project.reference.baseRef },
      project.policy,
      { executorWorkspaceId: agent.workspaceId, reviewerWorkspaceId: agent.workspaceId }
    )
    return { agent, hostId, ...project, selection }
  }

  ready(ticket: StudioTicket, agentId: string): boolean {
    try {
      const context = this.context(ticket, agentId)
      return (ticket.workspaces ?? []).some(
        (ref) =>
          ref.hostId === context.hostId &&
          ref.execution?.agentId === agentId &&
          ref.execution.projectId === context.reference.projectId &&
          ref.execution.repoId === context.repo.id &&
          ref.execution.mode === context.selection.mode &&
          (!context.selection.baseBranch ||
            ref.execution.baseRef === context.selection.baseBranch) &&
          (context.selection.mode !== 'reuse' ||
            ref.workspaceId === context.selection.executorWorkspaceId) &&
          this.path(ref.workspacePath, ref.hostId).length > 0
      )
    } catch {
      return false
    }
  }

  async verify(workspace: {
    workspaceId: string
    cwd: string
    executionHostId: string
  }): Promise<void> {
    const view = await this.read(workspace.workspaceId, workspace.executionHostId)
    if (this.path(view.path, view.hostId) !== this.path(workspace.cwd, workspace.executionHostId)) {
      throw new Error('studio_ticket_workspace_binding_changed')
    }
  }

  async prepare(ticket: StudioTicket, agentId: string): Promise<StudioTicketWorkspace> {
    const context = this.context(ticket, agentId)
    let workspaceId = context.selection.executorWorkspaceId
    if (!workspaceId) {
      throw new Error('studio_ticket_workspace_unverifiable')
    }
    if (context.selection.mode === 'isolated_worktree') {
      const scope = parseWorkspaceKey(workspaceId)
      if (
        scope?.type === 'folder' ||
        getRepoIdFromWorktreeId(scope?.type === 'worktree' ? scope.worktreeId : workspaceId) !==
          context.repo.id
      ) {
        workspaceId = getRepoMainWorktreeId(context.repo)
      }
    }
    const base = await this.read(workspaceId, context.hostId)
    this.assertRepo(workspaceId, base, context.repo, context.hostId)
    let effective = base
    let baseRef = context.selection.baseBranch
    if (context.selection.mode === 'isolated_worktree') {
      const create = this.deps.createManagedWorktree
      const list = this.deps.listDetectedManagedWorktrees
      if (!create || !list || !base.branch) {
        throw new Error('studio_ticket_worktree_owner_unavailable')
      }
      baseRef ??= base.branch
      const branch = `codex/studio-ticket-${createHash('sha256').update(ticket.ticketId).digest('hex').slice(0, 24)}`
      const marker = JSON.stringify({
        studioTicket: ticket.ticketId,
        projectId: context.reference.projectId,
        repoId: context.repo.id,
        baseWorkspaceId: base.id,
        baseRef
      })
      const target = await allocateStudioTaskWorktree(
        { createManagedWorktree: create, listDetectedManagedWorktrees: list },
        {
          repoSelector: context.repo.id,
          name: branch.slice('codex/'.length),
          branchNameOverride: branch,
          branchNameConflictPolicy: 'error',
          baseBranch: baseRef,
          comment: marker,
          displayName: ticket.title,
          displayNameKind: 'user',
          runHooks: false,
          setupDecision: 'inherit',
          awaitTerminalProvisioning: true,
          observeSetupCompletion: true,
          activate: false,
          lineage: { parentWorktree: base.id, comment: ticket.ticketId }
        },
        context.repo.id,
        {
          conflict: 'studio_ticket_worktree_conflict',
          catalog: 'studio_ticket_workspace_catalog_incomplete'
        }
      )
      workspaceId = target.id
      effective = await this.read(workspaceId, context.hostId)
      this.assertRepo(workspaceId, effective, context.repo, context.hostId)
    } else if (baseRef) {
      const branch =
        base.branch ?? (await this.read(getRepoMainWorktreeId(context.repo), context.hostId)).branch
      if (branch !== baseRef && branch !== `refs/heads/${baseRef}`) {
        throw new Error('studio_ticket_base_ref_unverifiable')
      }
    }
    await this.deps.wait(workspaceId)
    const ready = await this.read(workspaceId, context.hostId)
    this.assertRepo(workspaceId, ready, context.repo, context.hostId)
    if (this.path(ready.path, ready.hostId) !== this.path(effective.path, effective.hostId)) {
      throw new Error('studio_ticket_workspace_binding_changed')
    }
    return {
      hostId: ready.hostId,
      workspaceId,
      workspacePath: ready.hostId === 'local' ? this.path(ready.path, ready.hostId) : ready.path,
      execution: {
        agentId,
        projectId: context.reference.projectId,
        repoId: context.repo.id,
        mode: context.selection.mode,
        ...(baseRef ? { baseRef } : {})
      }
    }
  }

  private async read(workspaceId: string, hostId: string) {
    const view = View.parse(await this.deps.query(workspaceId))
    const scope = parseWorkspaceKey(workspaceId)
    const expected = scope?.type === 'worktree' ? scope.worktreeId : workspaceId
    if (!worktreeIdsEqual(view.id, expected) || view.hostId !== hostId || view.isArchived) {
      throw new Error('studio_ticket_workspace_binding_unverifiable')
    }
    return view
  }

  private assertRepo(
    workspaceId: string,
    view: z.infer<typeof View>,
    repo: { id: string; path: string },
    hostId: string
  ) {
    const scope = parseWorkspaceKey(workspaceId)
    if (scope?.type === 'folder') {
      if (
        this.deps.host(getRepoMainWorktreeId(repo)) !== hostId ||
        this.path(view.path, hostId) !== this.path(repo.path, hostId)
      ) {
        throw new Error('studio_ticket_workspace_repo_unverifiable')
      }
    } else if (
      getRepoIdFromWorktreeId(scope?.type === 'worktree' ? scope.worktreeId : workspaceId) !==
        repo.id ||
      (view.repoId && view.repoId !== repo.id)
    ) {
      throw new Error('studio_ticket_workspace_repo_unverifiable')
    }
  }

  private path(value: string, hostId: string): string {
    return hostId === 'local' ? canonicalDirectory(value) : normalizeRuntimePathForComparison(value)
  }
}
