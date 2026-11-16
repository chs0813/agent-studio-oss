import { createHash } from 'node:crypto'
import type { StudioDirectoryFilesystem } from './studio-folder-workspaces'
import { basename, dirname, join, normalize } from 'node:path'
import type { RuntimeManagedWorktreeCreateArgs } from '../runtime/runtime-managed-worktree-create-types'
import type { Store } from '../persistence'
import {
  allocateStudioTaskWorktree,
  findAllocatedTaskWorktree
} from './studio-task-worktree-allocation'
import { splitWorktreeId } from '../../shared/worktree/id'
import { studioWorkspaceSegment } from './studio-workspace-paths'
import type { StudioWorktreeLocation } from './studio-worktree-location'

type Runtime = {
  createManagedWorktree(
    request: RuntimeManagedWorktreeCreateArgs,
    location?: StudioWorktreeLocation
  ): Promise<unknown>
  listDetectedManagedWorktrees(
    selector: string,
    connectionId?: string | null,
    defaults?: boolean
  ): Promise<unknown>
  waitForManagedWorktreeSetup(selector: string): Promise<void>
}

type MemberWorktreeRequest = {
  agentId: string
  displayName: string
  repoId: string
  baseRef?: string
  membersRoot: string
}
const allocationErrors = {
  conflict: 'studio_worktree_owner_conflict',
  catalog: 'studio_worktree_catalog_unverifiable'
}

/** Permanent Agent workspaces reuse creation, exact conflict recovery and setup from the runtime. */
export class StudioPermanentWorktrees {
  private readonly pending = new Map<
    string,
    Promise<{ workspaceId: string; workspacePath: string }>
  >()
  constructor(
    private readonly deps: {
      runtime: Runtime
      filesystem: Pick<StudioDirectoryFilesystem, 'inspect'>
      store: Pick<
        Store,
        'getWorktreeMeta' | 'setWorktreeMeta' | 'getAllWorktreeMetaForHost' | 'getFolderWorkspaces'
      >
    }
  ) {}

  ensure(input: MemberWorktreeRequest) {
    const key = input.agentId
    const pending = this.pending.get(key)
    if (pending) {
      return pending.then((workspace) => this.workspace(workspace.workspaceId, input))
    }
    const operation = this.create(input)
    this.pending.set(key, operation)
    void operation.finally(() => this.pending.delete(key)).catch(() => undefined)
    return operation
  }

  async preview(
    input: MemberWorktreeRequest
  ): Promise<{ workspacePath: string; workspaceId?: string }> {
    const plan = await this.plan(input)
    return plan.existing
      ? this.workspace(plan.existing.id, input)
      : { workspacePath: join(input.membersRoot, plan.name) }
  }

  private async plan(input: MemberWorktreeRequest) {
    const { runtime, store } = this.deps
    if (input.baseRef !== undefined && !input.baseRef.trim()) {
      throw new Error('studio_worktree_base_required')
    }
    const metadata = store.getAllWorktreeMetaForHost('local')
    const owned = Object.entries(metadata).filter(
      ([, meta]) => meta.studioOwner?.kind === 'agent' && meta.studioOwner.id === input.agentId
    )
    if (
      owned.length > 1 ||
      (owned[0] && splitWorktreeId(owned[0][0])?.repoId !== input.repoId) ||
      store
        .getFolderWorkspaces()
        .some(
          (row) =>
            !row.connectionId &&
            row.studioOwner?.kind === 'agent' &&
            row.studioOwner.id === input.agentId
        )
    ) {
      throw new Error('studio_worktree_owner_conflict')
    }
    const identity = {
      branchNameOverride: `studio/agent/${createHash('sha256').update(input.agentId).digest('hex').slice(0, 32)}`,
      comment: `studio-permanent-agent:${input.agentId}`
    }
    const existing = await findAllocatedTaskWorktree(
      runtime,
      identity,
      input.repoId,
      allocationErrors
    )
    if (existing) {
      const workspace = this.workspace(existing.id, input)
      return { name: basename(workspace.workspacePath), identity, existing }
    }
    if (owned[0]) {
      throw new Error(allocationErrors.catalog)
    }
    let name: string | undefined
    for (let length = 8; !name && length <= 64; length += 4) {
      const candidate = studioWorkspaceSegment(input.displayName, input.agentId, length)
      const path = join(input.membersRoot, candidate)
      const registered =
        store.getFolderWorkspaces().some((row) => !row.connectionId && row.folderPath === path) ||
        Object.keys(metadata).some((id) => splitWorktreeId(id)?.worktreePath === path)
      if (!registered && (await this.deps.filesystem.inspect(path)) === 'missing') {
        name = candidate
      }
    }
    if (!name) {
      throw new Error('studio_worktree_owner_conflict')
    }
    return { name, identity, existing: undefined }
  }

  private async create(input: MemberWorktreeRequest) {
    const { runtime, store } = this.deps
    const { name, identity } = await this.plan(input)
    const owner = { kind: 'agent', id: input.agentId } as const
    const location: StudioWorktreeLocation = { workspaceRoot: input.membersRoot, owner }
    const row = await allocateStudioTaskWorktree(
      {
        createManagedWorktree: (request) => runtime.createManagedWorktree(request, location),
        listDetectedManagedWorktrees: (...args) => runtime.listDetectedManagedWorktrees(...args)
      },
      {
        repoSelector: input.repoId,
        name,
        nameWasGenerated: false,
        baseBranch: input.baseRef,
        ...identity,
        branchNameConflictPolicy: 'error',
        displayName: input.displayName,
        displayNameKind: 'user',
        activate: false,
        observeSetupCompletion: true,
        setupDecision: 'inherit'
      },
      input.repoId,
      allocationErrors
    )
    const workspace = this.workspace(row.id, input)
    store.setWorktreeMeta(row.id, { studioOwner: owner })
    await runtime.waitForManagedWorktreeSetup(row.id)
    return workspace
  }

  private workspace(id: string, input: MemberWorktreeRequest) {
    const parsed = splitWorktreeId(id)
    const previousOwner = this.deps.store.getWorktreeMeta(id)?.studioOwner
    if (
      !parsed ||
      parsed.repoId !== input.repoId ||
      normalize(dirname(parsed.worktreePath)) !== normalize(input.membersRoot) ||
      (previousOwner && (previousOwner.kind !== 'agent' || previousOwner.id !== input.agentId))
    ) {
      throw new Error('studio_worktree_owner_conflict')
    }
    return { workspaceId: id, workspacePath: parsed.worktreePath }
  }
}
