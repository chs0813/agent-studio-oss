import { z } from 'zod'
import type { ManagedAgentInstance } from './managed-agent-types'
import type { NativeSessionExecutionState } from './native-session-adapter-types'
import { StudioAgentWorkspaceRequestSchema } from './studio-agent-workspace'

export const StudioAgentWorkspaceMigrationSchema = z
  .object({
    agentId: z.string().trim().min(1).max(160),
    expectedRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    source: z
      .object({
        workspaceId: z.string().min(1).max(4096),
        hostId: z.string().min(1).max(160),
        workspacePath: z.string().min(1).max(4096).nullable()
      })
      .strict(),
    workspacePreparation: StudioAgentWorkspaceRequestSchema
  })
  .strict()
export type StudioAgentWorkspaceMigration = z.infer<typeof StudioAgentWorkspaceMigrationSchema>

export type StudioAgentWorkspaceMigrationResult = {
  instance: ManagedAgentInstance
  previousWorkspace: StudioAgentWorkspaceMigration['source']
  /** A fact about the retained private scope, never a claim that the native session moved. */
  privateExecutionState: NativeSessionExecutionState | 'not_bound'
}

/** Internal original-owner commit; the renderer cannot supply a replacement session or identity. */
export type StudioAgentWorkspaceMigrationCommit = {
  expectedRevision: number
  expectedHostId: string
  source: ManagedAgentInstance
  target: Pick<ManagedAgentInstance, 'workspaceId' | 'workspacePath'>
}
