import { z } from 'zod'
import type { RuntimeManagedWorktreeCreateArgs } from '../runtime/runtime-managed-worktree-create-types'

export const StudioTaskWorktreeRowSchema = z.object({
  id: z.string(),
  repoId: z.string(),
  branch: z.string(),
  comment: z.string(),
  isArchived: z.boolean().optional()
})

type Runtime = {
  createManagedWorktree(request: RuntimeManagedWorktreeCreateArgs): Promise<unknown>
  listDetectedManagedWorktrees(
    selector: string,
    connectionId?: string | null,
    defaults?: boolean
  ): Promise<unknown>
}

type AllocationIdentity = Pick<RuntimeManagedWorktreeCreateArgs, 'branchNameOverride' | 'comment'>

function matchesAllocation(
  row: z.infer<typeof StudioTaskWorktreeRowSchema>,
  request: AllocationIdentity,
  repoId: string
) {
  return (
    row.repoId === repoId &&
    (row.branch === request.branchNameOverride ||
      row.branch === `refs/heads/${request.branchNameOverride}`) &&
    row.comment === request.comment &&
    !row.isArchived
  )
}

/** Read the authoritative original catalog without creating or reserving a worktree. */
export async function findAllocatedTaskWorktree(
  runtime: Pick<Runtime, 'listDetectedManagedWorktrees'>,
  request: AllocationIdentity,
  repoId: string,
  errors: { conflict: string; catalog: string }
) {
  const branch = request.branchNameOverride
  const marker = request.comment
  if (!branch || !marker) {
    throw new Error(errors.conflict)
  }
  const listing = z
    .object({
      worktrees: z.array(StudioTaskWorktreeRowSchema),
      authoritative: z.boolean(),
      repoId: z.string()
    })
    .parse(await runtime.listDetectedManagedWorktrees(repoId, undefined, false))
  if (!listing.authoritative || listing.repoId !== repoId) {
    throw new Error(errors.catalog)
  }
  const found = listing.worktrees.filter(
    (row) =>
      row.branch === branch || row.branch === `refs/heads/${branch}` || row.comment === marker
  )
  if (found.length > 1 || found.some((row) => !matchesAllocation(row, request, repoId))) {
    throw new Error(errors.conflict)
  }
  return found[0]
}

/** Both native review and automation reuse the original Orca owner and exact persisted marker. */
export async function allocateStudioTaskWorktree(
  runtime: Runtime,
  request: RuntimeManagedWorktreeCreateArgs,
  repoId: string,
  errors: { conflict: string; catalog: string }
) {
  const find = () => findAllocatedTaskWorktree(runtime, request, repoId, errors)
  const existing = await find()
  if (existing) {
    return existing
  }
  try {
    const result = z
      .object({ worktree: StudioTaskWorktreeRowSchema })
      .parse(await runtime.createManagedWorktree(request))
    if (!matchesAllocation(result.worktree, request, repoId)) {
      throw new Error(errors.conflict)
    }
    return result.worktree
  } catch (error) {
    // A lost response cannot authorize a replacement branch or a different workspace.
    const recovered = await find()
    if (!recovered) {
      throw error
    }
    return recovered
  }
}
