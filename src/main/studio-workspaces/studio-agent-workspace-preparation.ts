import { resolveWorktreeCreateRoute } from '../worktree-create-execution-host-route'
import {
  managedAgentWorkspaceHost,
  type ManagedAgentWorkspaceSource
} from '../native-session/managed-agent-workspace-host'
import { posix, win32 } from 'node:path'
import type { Store } from '../persistence'
import {
  type StudioAgentWorkspaceRequest,
  supportsStudioWorkspaceSystem
} from '../../shared/studio-agent-workspace'
import type { StudioHostWorkspaces } from './studio-host-workspaces'
import type { StudioPermanentWorktrees } from './studio-permanent-worktrees'
import { studioProjectRepo, studioProjectWorkspace } from '../../shared/studio-project-directory'
import { resolveStudioProjectSubfolder } from './studio-project-subfolder'

export type AgentWorkspacePreparationDeps = {
  store: Pick<
    Store,
    'getManagedAgentDirectory' | 'getRepos' | 'getFolderWorkspaces' | 'getProjectGroups'
  > &
    Pick<ManagedAgentWorkspaceSource, 'getWorktreeMeta'>
  workspaces: (
    hostId: string
  ) => Pick<StudioHostWorkspaces, 'directories' | 'filesystem' | 'platform'>
  worktrees: StudioPermanentWorktrees
}
type Identity = Pick<ReturnType<Store['previewManagedAgentCreation']>, 'instance' | 'assignments'>

/** Creation and existing-member migration register targets with the same original owners. */
export async function prepareStudioAgentWorkspace(
  deps: AgentWorkspacePreparationDeps,
  identity: Identity,
  workspacePreparation: StudioAgentWorkspaceRequest
): Promise<{ workspaceId: string; workspacePath: string | null }> {
  if (!supportsStudioWorkspaceSystem(identity.instance.system)) {
    throw new Error('studio_agent_workspace_system_unsupported')
  }
  const hostId = managedAgentWorkspaceHost(identity.instance.workspaceId, deps.store)
  if (!hostId) {
    throw new Error('studio_agent_workspace_host_unsupported')
  }
  const { directories, filesystem, platform } = deps.workspaces(hostId)
  const directory = deps.store.getManagedAgentDirectory()
  const assigned = new Set(identity.assignments.flatMap((row) => row.roleIds))
  const units = directory.organizationUnits ?? []
  const departments = units.filter((unit) =>
    directory.roles.some((row) => row.organizationUnitId === unit.id && assigned.has(row.id))
  )
  if (workspacePreparation.kind === 'department-default' && !departments.length) {
    return {
      workspaceId: identity.instance.workspaceId,
      workspacePath: identity.instance.workspacePath
    }
  }
  const selected =
    workspacePreparation.kind === 'department-default'
      ? departments.length === 1
        ? departments[0]?.id
        : undefined
      : workspacePreparation.departmentId
  const unit = departments.find((row) => row.id === selected)
  if (!unit) {
    throw new Error('studio_agent_department_mismatch')
  }
  // One member per existing checkout folder: the project's workspace, a narrower working folder.
  if (workspacePreparation.kind === 'project-subfolder') {
    const project =
      unit.kind === 'group' ? undefined : studioProjectRepo(deps.store.getRepos(), unit.projectId)
    if (!project) {
      throw new Error('studio_project_directory_not_found')
    }
    const workspacePath = await resolveStudioProjectSubfolder(
      project.path,
      workspacePreparation.path,
      filesystem.realpath?.bind(filesystem)
    )
    if (!workspacePath) {
      throw new Error('studio_project_subfolder_outside_project')
    }
    if ((await filesystem.inspect(workspacePath)) !== 'directory') {
      throw new Error('studio_project_subfolder_not_found')
    }
    return { workspaceId: studioProjectWorkspace(project).workspaceId, workspacePath }
  }
  // A project department works in its project's directory; a worktree stays an explicit choice.
  if (unit.kind !== 'group' && workspacePreparation.kind !== 'permanent-worktree') {
    const project = studioProjectRepo(deps.store.getRepos(), unit.projectId)
    if (project) {
      return studioProjectWorkspace(project)
    }
    if (workspacePreparation.kind === 'project-directory') {
      throw new Error('studio_project_directory_not_found')
    }
  }
  let target: { workspaceId: string; workspacePath: string }
  if (workspacePreparation.kind !== 'permanent-worktree') {
    const chief = unit.kind === 'group' && Boolean(unit.leadRoleId && assigned.has(unit.leadRoleId))
    if (unit.kind === 'group' && !chief) {
      throw new Error('studio_agent_department_required')
    }
    const folder = await directories.ensure(
      { kind: 'agent', id: identity.instance.id },
      chief
        ? { kind: 'chief' }
        : {
            kind: 'agent',
            id: identity.instance.id,
            name: identity.instance.displayName,
            department: { id: unit.id, name: unit.name }
          }
    )
    target = { workspaceId: `folder:${folder.id}`, workspacePath: folder.folderPath }
  } else {
    if (unit.kind === 'group') {
      throw new Error('studio_chief_worktree_not_default')
    }
    const repo = deps.store.getRepos().find((row) => row.id === workspacePreparation.repoId)
    if (!repo) {
      throw new Error('studio_agent_repository_not_found')
    }
    if (hostId !== 'local' || resolveWorktreeCreateRoute(repo).kind !== 'local') {
      throw new Error('studio_agent_workspace_host_unsupported')
    }
    const department = await directories.ensure(
      { kind: 'department', id: unit.id },
      { kind: 'department', id: unit.id, name: unit.name }
    )
    const paths = platform === 'win32' ? win32 : posix
    const membersRoot = paths.join(paths.dirname(department.folderPath), '成员')
    const state = await filesystem.inspect(membersRoot)
    if (state === 'other') {
      throw new Error('studio_workspace_path_not_directory')
    }
    if (state === 'missing') {
      await filesystem.mkdir(membersRoot)
    }
    target = await deps.worktrees.ensure({
      agentId: identity.instance.id,
      displayName: identity.instance.displayName,
      repoId: repo.id,
      baseRef: workspacePreparation.baseRef,
      membersRoot
    })
  }
  return target
}
