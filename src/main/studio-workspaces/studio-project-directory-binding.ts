import { z } from 'zod'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { Repo } from '../../shared/repo-types'
import { studioProjectRepo, studioProjectWorkspace } from '../../shared/studio-project-directory'
import { departmentSeatedAgents } from '../studio-tickets/studio-department-room'

export const ProjectDirectoryBindingSchema = z
  .object({ unitId: z.string().trim().min(1).max(160) })
  .strict()

export type ProjectDirectoryBinding = {
  bound: string[]
  failed: { agentId: string; reason: string }[]
}

type Dependencies = {
  directory: () => ManagedAgentDirectorySnapshot
  agents: () => readonly Pick<
    ManagedAgentInstance,
    'id' | 'workspaceId' | 'workspacePath' | 'disabled'
  >[]
  repos: () => readonly Pick<Repo, 'id' | 'path' | 'upstream' | 'repoIcon' | 'gitRemoteIdentity'>[]
  hostOf: (workspaceId: string) => string | null
  /** The guarded default-workspace migration; it refuses a busy or running Agent. */
  migrate: (value: unknown) => Promise<unknown>
}

/**
 * Point every Agent seated in a project department at the project's directory. Each move goes
 * through the original migration owner, so a busy Agent is reported and keeps its directory.
 */
export async function bindProjectDirectory(
  deps: Dependencies,
  input: unknown
): Promise<ProjectDirectoryBinding> {
  const { unitId } = ProjectDirectoryBindingSchema.parse(input)
  const unit = deps.directory().organizationUnits?.find((entry) => entry.id === unitId)
  const repo = studioProjectRepo(deps.repos(), unit?.projectId)
  if (!unit || unit.kind === 'group' || !repo) {
    throw new Error('studio_project_directory_not_found')
  }
  const target = studioProjectWorkspace(repo)
  const result: ProjectDirectoryBinding = { bound: [], failed: [] }
  for (const agentId of departmentSeatedAgents(deps.directory(), unit.id, unit.projectId ?? null)) {
    const agent = deps.agents().find((entry) => entry.id === agentId)
    if (!agent || agent.disabled || agent.workspaceId === target.workspaceId) {
      continue
    }
    const hostId = deps.hostOf(agent.workspaceId)
    try {
      if (!hostId) {
        throw new Error('studio_agent_workspace_host_unsupported')
      }
      await deps.migrate({
        agentId,
        expectedRevision: deps.directory().revision,
        source: {
          workspaceId: agent.workspaceId,
          hostId,
          workspacePath: agent.workspacePath ?? null
        },
        workspacePreparation: { kind: 'project-directory', departmentId: unit.id }
      })
      result.bound.push(agentId)
    } catch (cause) {
      result.failed.push({
        agentId,
        reason: cause instanceof Error ? cause.message : String(cause)
      })
    }
  }
  return result
}
