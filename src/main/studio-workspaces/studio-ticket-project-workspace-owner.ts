import type { RuntimeManagedWorktreeCreateArgs } from '../runtime/runtime-managed-worktree-create-types'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import { readStudioTicketProject } from '../studio-tickets/studio-ticket-project-ref'
import { StudioTicketProjectWorkspaces } from './studio-ticket-project-workspaces'
import { studioWorkspaceSelector } from './studio-workspace-selector'

export type StudioTicketProjectWorkspaceRuntime = Partial<{
  showManagedTerminalWorkspace(selector: string): Promise<unknown>
  createManagedWorktree(request: RuntimeManagedWorktreeCreateArgs): Promise<unknown>
  listDetectedManagedWorktrees(
    selector: string,
    connectionId?: string | null,
    defaults?: boolean
  ): Promise<unknown>
  waitForManagedWorktreeSetup(selector: string): Promise<void>
}>

/** Adapt original project, host, Git and setup owners. Reads never infer remote paths locally. */
export function studioTicketProjectWorkspaceOwner(
  source: ManagedAgentSource,
  runtime: StudioTicketProjectWorkspaceRuntime
) {
  const query = runtime.showManagedTerminalWorkspace
  const wait = runtime.waitForManagedWorktreeSetup
  const create = runtime.createManagedWorktree
  const list = runtime.listDetectedManagedWorktrees
  if (!query || !wait) {
    return undefined
  }
  return new StudioTicketProjectWorkspaces({
    agents: () => source.getManagedAgentInstances(),
    project: (ticket) => {
      const current = readStudioTicketProject(ticket, source)
      const repo = source.getRepos?.().find((row) => row.id === current?.reference.repoId)
      if (!current || !repo?.path) {
        throw new Error('studio_ticket_project_source_unavailable')
      }
      return { reference: current.reference, repo, policy: current.project.taskWorkspacePolicy }
    },
    host: (workspaceId) => managedAgentWorkspaceHost(workspaceId, source),
    query: (workspaceId) => query.call(runtime, studioWorkspaceSelector(workspaceId)),
    wait: (workspaceId) => wait.call(runtime, studioWorkspaceSelector(workspaceId)),
    ...(create ? { createManagedWorktree: create.bind(runtime) } : {}),
    ...(list ? { listDetectedManagedWorktrees: list.bind(runtime) } : {})
  })
}
