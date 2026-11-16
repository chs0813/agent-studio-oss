import { z } from 'zod'

const id = z.string().trim().min(1).max(160)
export const StudioDepartmentChoiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }).strict(),
  z.object({ kind: z.literal('existing'), unitId: id }).strict(),
  z.object({ kind: z.literal('new'), name: z.string().trim().min(1).max(80) }).strict()
])
export type StudioDepartmentChoice = z.infer<typeof StudioDepartmentChoiceSchema>

export const StudioAgentWorkspacePreviewRequestSchema = z
  .object({
    agentId: id,
    displayName: z.string().trim().min(1).max(80),
    system: z.string().trim().min(1).max(80),
    workspaceId: z.string().min(1).max(4096),
    mode: z.enum(['department', 'worktree']),
    department: StudioDepartmentChoiceSchema,
    roleIds: z.array(id).max(100),
    repoId: id.optional(),
    expectedRevision: z.number().int().nonnegative()
  })
  .strict()
export type StudioAgentWorkspacePreviewRequest = z.infer<
  typeof StudioAgentWorkspacePreviewRequestSchema
>
export type StudioAgentWorkspacePreview = {
  workspacePath: string
  workspaceId?: string
  kind: 'folder' | 'worktree'
  hostId: string
  revision: number
}

export const StudioAgentWorkspaceRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('department-default') }).strict(),
  z.object({ kind: z.literal('personal'), departmentId: id }).strict(),
  z
    .object({
      kind: z.literal('permanent-worktree'),
      departmentId: id,
      repoId: id,
      baseRef: z.string().trim().min(1).max(1000).optional()
    })
    .strict()
])
export type StudioAgentWorkspaceRequest = z.infer<typeof StudioAgentWorkspaceRequestSchema>

export const STUDIO_WORKSPACE_SYSTEMS = [
  'claude',
  'codex',
  'hermes',
  'grok',
  'workbuddy',
  'antigravity'
] as const
export function supportsStudioWorkspaceSystem(system: string): boolean {
  return STUDIO_WORKSPACE_SYSTEMS.some((value) => value === system)
}
