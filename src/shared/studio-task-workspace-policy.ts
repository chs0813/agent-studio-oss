import { z } from 'zod'

const id = z.string().trim().min(1).max(200)
export const StudioTaskWorkspacePolicySchema = z
  .object({
    executorWorkspaceId: id.optional(),
    reviewerWorkspaceId: id.optional(),
    mode: z.enum(['reuse', 'isolated_worktree']).default('reuse'),
    baseBranch: z.string().trim().min(1).max(240).optional()
  })
  .strict()
export type StudioTaskWorkspacePolicy = z.infer<typeof StudioTaskWorkspacePolicySchema>

export function resolveStudioTaskWorkspacePolicy(
  request: {
    executorWorkspaceId?: string
    reviewerWorkspaceId?: string
    workspaceMode?: StudioTaskWorkspacePolicy['mode']
    baseBranch?: string
  },
  project: StudioTaskWorkspacePolicy | null | undefined,
  defaults: { executorWorkspaceId: string; reviewerWorkspaceId: string }
): StudioTaskWorkspacePolicy {
  return StudioTaskWorkspacePolicySchema.parse({
    executorWorkspaceId:
      request.executorWorkspaceId ?? project?.executorWorkspaceId ?? defaults.executorWorkspaceId,
    reviewerWorkspaceId:
      request.reviewerWorkspaceId ?? project?.reviewerWorkspaceId ?? defaults.reviewerWorkspaceId,
    mode:
      request.workspaceMode ?? (request.executorWorkspaceId ? 'reuse' : project?.mode) ?? 'reuse',
    ...((request.baseBranch ?? project?.baseBranch)
      ? { baseBranch: request.baseBranch ?? project?.baseBranch }
      : {})
  })
}
