import { z } from 'zod'
import { ResultRefSchema, ArtifactRefSchema } from './agent-studio/collaboration-kernel-types'

const id = z.string().trim().min(1).max(240)
export const StudioTicketAssigneeSchema = z.object({ kind: z.literal('role'), roleId: id }).strict()
/** Registered source-control Project identity; it is separate from an organization scope. */
export const StudioTicketProjectRefSchema = z
  .object({
    projectId: id,
    repoId: id,
    baseRef: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .refine((value) => !/[\r\n\0]/.test(value))
      .optional(),
    workspaceMode: z.enum(['reuse', 'isolated_worktree']).optional()
  })
  .strict()
export type StudioTicketProjectRef = z.infer<typeof StudioTicketProjectRefSchema>
export const StudioTicketExecutionWorkspaceSchema = z
  .object({
    agentId: id,
    projectId: id,
    repoId: id,
    mode: z.enum(['reuse', 'isolated_worktree']),
    baseRef: z.string().min(1).max(1000).optional()
  })
  .strict()
export const StudioTicketArtifactRefSchema = z.union([ResultRefSchema, ArtifactRefSchema])
export type StudioTicketArtifactRef = z.infer<typeof StudioTicketArtifactRefSchema>
export const StudioTicketArtifactsSchema = z.array(StudioTicketArtifactRefSchema).max(100)
