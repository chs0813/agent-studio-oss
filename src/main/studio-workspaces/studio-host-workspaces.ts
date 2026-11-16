import { app } from 'electron'
import { join, win32 } from 'node:path'
import type { Store } from '../persistence'
import { parseExecutionHostId } from '../../shared/execution-host'
import { StudioWorkspaceRootsSchema } from '../../shared/studio-workspace-roots'
import {
  StudioFolderWorkspaces,
  type StudioFolderWorkspaceStore,
  type StudioDirectoryFilesystem
} from './studio-folder-workspaces'
import { studioLocalFilesystem } from './studio-local-filesystem'
import { studioSshFilesystem } from './studio-ssh-filesystem'

type Source = Partial<StudioFolderWorkspaceStore & Pick<Store, 'getSettings'>>
export type StudioHostWorkspaces = {
  directories: StudioFolderWorkspaces
  filesystem: StudioDirectoryFilesystem
  platform: 'posix' | 'win32'
  root: string
  hostId: string
}
const services = new WeakMap<object, Map<string, StudioHostWorkspaces>>()
const notifications = new WeakMap<object, () => void>()

export function setStudioWorkspaceCatalogNotifier(source: object, changed: () => void): void {
  notifications.set(source, changed)
}

export function studioHostWorkspaces(
  source: Source,
  hostId: string,
  changed?: () => void
): StudioHostWorkspaces | null {
  if (changed) {
    notifications.set(source, changed)
  }
  const host = parseExecutionHostId(hostId)
  if (!host || host.kind === 'runtime') {
    throw new Error('studio_workspace_host_unsupported')
  }
  const roots = StudioWorkspaceRootsSchema.parse(source.getSettings?.().studioWorkspaceRoots ?? {})
  const root =
    roots[host.id] ??
    (host.kind === 'local' ? join(app.getPath('documents'), 'Agent Studio') : undefined)
  if (!root) {
    throw new Error('studio_workspace_root_required')
  }
  const byHost = services.get(source) ?? new Map<string, StudioHostWorkspaces>()
  const existing = byHost.get(host.id)
  if (existing?.root === root) {
    return existing
  }
  const {
    getFolderWorkspaces,
    getProjectGroups,
    createProjectGroup,
    createFolderWorkspace,
    updateFolderWorkspace
  } = source
  if (
    !getFolderWorkspaces ||
    !getProjectGroups ||
    !createProjectGroup ||
    !createFolderWorkspace ||
    !updateFolderWorkspace
  ) {
    return null
  }
  const filesystem =
    host.kind === 'local' ? studioLocalFilesystem : studioSshFilesystem(host.targetId)
  const platform =
    host.kind === 'local'
      ? process.platform === 'win32'
        ? 'win32'
        : 'posix'
      : win32.isAbsolute(root) && !root.startsWith('/')
        ? 'win32'
        : 'posix'
  const directories = new StudioFolderWorkspaces({
    store: {
      getFolderWorkspaces: getFolderWorkspaces.bind(source),
      getProjectGroups: getProjectGroups.bind(source),
      createProjectGroup: createProjectGroup.bind(source),
      createFolderWorkspace: createFolderWorkspace.bind(source),
      updateFolderWorkspace: updateFolderWorkspace.bind(source)
    },
    root,
    platform,
    connectionId: host.kind === 'ssh' ? host.targetId : null,
    filesystem,
    changed: () => notifications.get(source)?.()
  })
  const context: StudioHostWorkspaces = { directories, filesystem, root, hostId: host.id, platform }
  byHost.set(host.id, context)
  services.set(source, byHost)
  return context
}
