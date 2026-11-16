import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { parseWorkspaceKey } from '../../shared/workspace-scope'
import { canonicalDirectory } from '../room-v2/room-v2-native-owner-paths'
import type { N8nReviewLaunch } from './n8n-review-launch-types'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import { studioWorkspaceSelector as n8nReviewWorkspaceSelector } from '../studio-workspaces/studio-workspace-selector'
export { studioWorkspaceSelector as n8nReviewWorkspaceSelector } from '../studio-workspaces/studio-workspace-selector'

export const N8nReviewExecutionWorkspaceSchema = z
  .object({
    workspaceId: z.string().min(1),
    cwd: z.string().min(1),
    executionHostId: z.string().min(1)
  })
  .strict()
export type N8nReviewExecutionWorkspace = z.infer<typeof N8nReviewExecutionWorkspaceSchema>
export type ResolveN8nReviewWorkspace = (
  workspaceId: string
) => Promise<N8nReviewExecutionWorkspace>

export type WaitN8nReviewWorkspaceSetup = (workspace: N8nReviewExecutionWorkspace) => Promise<void>

/** Original Orca selector owns catalog, folder/worktree and host resolution. */
export function createN8nReviewWorkspaceResolver(
  query: (selector: string) => Promise<unknown>
): ResolveN8nReviewWorkspace {
  return async (workspaceId) => {
    const selector = n8nReviewWorkspaceSelector(workspaceId)
    const target = z
      .object({ id: z.string(), path: z.string().min(1), hostId: z.string().min(1) })
      .parse(await query(selector))
    const scope = parseWorkspaceKey(workspaceId)
    const expected = scope?.type === 'worktree' ? scope.worktreeId : workspaceId
    if (target.id !== expected) {
      throw new Error('n8n_review_workspace_identity_mismatch')
    }
    if (target.hostId !== 'local') {
      throw new Error('n8n_review_workspace_remote_unsupported')
    }
    return { workspaceId, cwd: canonicalDirectory(target.path), executionHostId: target.hostId }
  }
}

/** Ground before writing the launch; recovery may verify but cannot relocate the frozen turn. */
export async function groundN8nReviewWorkspaces(
  launch: N8nReviewLaunch,
  agents: ManagedAgentSource,
  resolve?: ResolveN8nReviewWorkspace,
  recovery = false
): Promise<N8nReviewLaunch> {
  const targets: N8nReviewLaunch['targets'] = []
  for (const target of launch.targets) {
    const creation = target.sessionCreation
    const task = launch.definition.nodes.find((node) => node.id === target.nodeId)?.task
    if (!creation || !task) {
      targets.push(target)
      continue
    }
    const frozen = creation.executionWorkspace
    if (recovery && !frozen) {
      targets.push(target)
      continue
    }
    if (!resolve) {
      if (
        frozen ||
        agents.getManagedAgentInstances().find((agent) => agent.id === task.targetAgentId)
          ?.workspaceId !== task.workspaceId
      ) {
        throw new Error('n8n_review_workspace_resolver_unavailable')
      }
      targets.push(target)
      continue
    }
    // Floating terminals have a native cwd but no registered workspace selector.
    if (task.workspaceId === 'global-floating-terminal' && !frozen) {
      targets.push(target)
      continue
    }
    const workspace = N8nReviewExecutionWorkspaceSchema.parse(await resolve(task.workspaceId))
    if (workspace.workspaceId !== task.workspaceId || workspace.executionHostId !== 'local') {
      throw new Error('n8n_review_workspace_identity_mismatch')
    }
    if (frozen && !isDeepStrictEqual(frozen, workspace)) {
      throw new Error('n8n_review_workspace_changed')
    }
    targets.push({
      ...target,
      sessionCreation: { ...creation, executionWorkspace: workspace },
      authority: { executionHostId: workspace.executionHostId, approvedRoot: workspace.cwd }
    })
  }
  return { ...launch, targets }
}
