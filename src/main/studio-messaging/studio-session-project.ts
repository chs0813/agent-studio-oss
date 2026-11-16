import {
  isPathInsideOrEqual,
  normalizeRuntimePathForComparison
} from '../../shared/cross-platform-path'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { OrganizationUnit } from '../../shared/managed-agent-structure-types'
import { parseWorkspaceKey } from '../../shared/workspace-scope'
import { splitWorktreeId } from '../../shared/worktree/id'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import {
  managedAgentWorkspaceProject,
  type ManagedAgentWorkspaceProjectSource
} from '../native-session/managed-agent-workspace-project'
import {
  readAllWorktreeMetaForHost,
  type HostQualifiedWorktreeMetaStore
} from '../persistence/host-qualified-worktree-meta'

export type StudioSessionProjectSource = ManagedAgentWorkspaceProjectSource &
  Partial<Pick<HostQualifiedWorktreeMetaStore, 'getAllWorktreeMeta' | 'getAllWorktreeMetaForHost'>>

const samePath = (left: string, right: string) =>
  normalizeRuntimePathForComparison(left) === normalizeRuntimePathForComparison(right)

/** Native private sessions are local; profile role assignments never prove workspace ownership. */
export function studioSessionProject(
  binding: NativeSessionBinding,
  agent: ManagedAgentInstance | undefined,
  source?: StudioSessionProjectSource,
  units: readonly OrganizationUnit[] = []
): string | null {
  if (
    !agent ||
    agent.disabled ||
    agent.id !== binding.managedAgentId ||
    agent.system !== binding.agent ||
    !binding.cwd ||
    managedAgentWorkspaceHost(agent.workspaceId, source) !== 'local'
  ) {
    return null
  }
  const cwd = binding.cwd
  const scope = parseWorkspaceKey(agent.workspaceId)
  const worktreeId = scope?.type === 'worktree' ? scope.worktreeId : agent.workspaceId
  const folders = source?.getFolderWorkspaces?.() ?? []
  const folder =
    scope?.type === 'folder'
      ? folders.find((entry) => entry.id === scope.folderWorkspaceId && !entry.isArchived)
      : undefined
  const defaultPath =
    agent.workspacePath ?? folder?.folderPath ?? splitWorktreeId(worktreeId)?.worktreePath
  if (defaultPath && samePath(defaultPath, binding.cwd)) {
    if (!folder) {
      return managedAgentWorkspaceProject(agent.workspaceId, source)?.id ?? null
    }
    if (
      !samePath(folder.folderPath, cwd) ||
      (folder.studioOwner?.kind === 'agent' && folder.studioOwner.id !== agent.id)
    ) {
      return null
    }
    const departments = folders
      .filter(
        (entry) =>
          !entry.isArchived &&
          entry.studioSetup === 'ready' &&
          entry.studioOwner?.kind === 'department' &&
          entry.projectGroupId === folder.projectGroupId &&
          isPathInsideOrEqual(entry.folderPath, folder.folderPath) &&
          managedAgentWorkspaceHost(`folder:${entry.id}`, source) === 'local'
      )
      .sort((left, right) => right.folderPath.length - left.folderPath.length)
    const closest = departments[0]
    if (!closest || departments[1]?.folderPath.length === closest.folderPath.length) {
      return null
    }
    return units.find((unit) => unit.id === closest.studioOwner?.id)?.projectId ?? null
  }
  if (!source?.getAllWorktreeMeta) {
    return null
  }
  const meta = readAllWorktreeMetaForHost(
    {
      getAllWorktreeMeta: source.getAllWorktreeMeta.bind(source),
      getAllWorktreeMetaForHost: source.getAllWorktreeMetaForHost?.bind(source)
    },
    'local'
  )
  const projects = new Set(
    Object.keys(meta).flatMap((id) => {
      const parsed = splitWorktreeId(id)
      if (!parsed || meta[id].isArchived || !samePath(parsed.worktreePath, cwd)) {
        return []
      }
      const project = managedAgentWorkspaceProject(id, {
        getRepos: source.getRepos?.bind(source),
        getProjects: source.getProjects?.bind(source),
        getProjectHostSetups: source.getProjectHostSetups?.bind(source),
        getWorktreeMeta: (key) => meta[key]
      })
      return project ? [project.id] : []
    })
  )
  return projects.size === 1 ? (projects.values().next().value ?? null) : null
}
