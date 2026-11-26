import { posix, win32 } from 'node:path'
import type { Store } from '../persistence'
import type { FolderWorkspace } from '../../shared/folder-workspace-types'
import {
  StudioWorkspaceOwnerSchema,
  type StudioWorkspaceOwner
} from '../../shared/studio-workspace-owner'
import {
  studioWorkspacePath,
  studioWorkspaceSegment,
  type StudioWorkspaceLocation
} from './studio-workspace-paths'

export type StudioFolderWorkspaceStore = Pick<
  Store,
  | 'getFolderWorkspaces'
  | 'getProjectGroups'
  | 'createProjectGroup'
  | 'createFolderWorkspace'
  | 'updateFolderWorkspace'
>
export type StudioDirectoryFilesystem = {
  mkdir(path: string): Promise<void>
  inspect(path: string): Promise<'directory' | 'missing' | 'other'>
  /** Resolves symbolic links, so a folder named through a link and its target compare equal. */
  realpath?(path: string): Promise<string>
}

/** Reserves and recovers directory creation in the original folder catalog. */
export class StudioFolderWorkspaces {
  private readonly pending = new Map<string, Promise<FolderWorkspace>>()
  constructor(
    private readonly deps: {
      store: StudioFolderWorkspaceStore
      root: string
      platform: 'posix' | 'win32'
      connectionId: string | null
      filesystem: StudioDirectoryFilesystem
      changed?: () => void
    }
  ) {}

  async preview(
    ownerInput: StudioWorkspaceOwner,
    location: StudioWorkspaceLocation
  ): Promise<{ folderPath: string; workspaceId?: string }> {
    const owner = StudioWorkspaceOwnerSchema.parse(ownerInput)
    if (
      (location.kind === 'chief' ? 'agent' : location.kind) !== owner.kind ||
      (location.kind !== 'chief' && location.id !== owner.id)
    ) {
      throw new Error('studio_workspace_owner_mismatch')
    }
    const existing = this.findOwned(owner)
    if (existing) {
      return { folderPath: existing.folderPath, workspaceId: existing.id }
    }
    const department =
      location.kind === 'agent'
        ? await this.preview(
            { kind: 'department', id: location.department.id },
            { kind: 'department', ...location.department }
          )
        : null
    return { folderPath: await this.availablePath(location, department) }
  }

  ensure(
    ownerInput: StudioWorkspaceOwner,
    location: StudioWorkspaceLocation
  ): Promise<FolderWorkspace> {
    const owner = StudioWorkspaceOwnerSchema.parse(ownerInput)
    if (
      (location.kind === 'chief' ? 'agent' : location.kind) !== owner.kind ||
      (location.kind !== 'chief' && location.id !== owner.id)
    ) {
      return Promise.reject(new Error('studio_workspace_owner_mismatch'))
    }
    const key = `${owner.kind}:${owner.id}`
    const pending = this.pending.get(key)
    if (pending) {
      return pending
    }
    const operation = this.prepare(owner, location)
    this.pending.set(key, operation)
    void operation.finally(() => this.pending.delete(key)).catch(() => undefined)
    return operation
  }

  private changed(): void {
    try {
      this.deps.changed?.()
    } catch {
      console.error('[studio] workspace catalog notification failed')
    }
  }

  archiveCollaboration(ticketId: string): void {
    const owner = StudioWorkspaceOwnerSchema.parse({ kind: 'collaboration', id: ticketId })
    const row = this.findOwned(owner)
    if (!row || row.studioSetup !== 'ready') {
      throw new Error('studio_workspace_not_ready')
    }
    this.deps.store.updateFolderWorkspace(row.id, { isArchived: true })
    this.deps.changed?.()
  }

  private findOwned(owner: StudioWorkspaceOwner): FolderWorkspace | undefined {
    const matches = this.deps.store
      .getFolderWorkspaces()
      .filter(
        (row) =>
          row.studioOwner?.kind === owner.kind &&
          row.studioOwner.id === owner.id &&
          (row.connectionId ?? null) === this.deps.connectionId
      )
    if (matches.length > 1 || matches[0]?.isArchived) {
      throw new Error('studio_workspace_owner_conflict')
    }
    return matches[0]
  }

  private registeredPath(path: string, location: StudioWorkspaceLocation): boolean {
    const paths = this.deps.platform === 'win32' ? win32 : posix
    const reserved = location.kind === 'department' ? paths.dirname(path) : path
    return this.deps.store
      .getFolderWorkspaces()
      .some(
        (row) =>
          (row.connectionId ?? null) === this.deps.connectionId &&
          (row.folderPath === path || row.folderPath === reserved)
      )
  }

  private async availablePath(
    location: StudioWorkspaceLocation,
    department: { folderPath: string } | null
  ): Promise<string> {
    const { root, platform, filesystem } = this.deps
    if (location.kind === 'public') {
      const path = studioWorkspacePath(root, platform, location)
      if ((await filesystem.inspect(path)) === 'other' || this.registeredPath(path, location)) {
        throw new Error('studio_workspace_path_conflict')
      }
      return path
    }
    for (let length = 8; length <= 64; length += 4) {
      const paths = platform === 'win32' ? win32 : posix
      const path =
        location.kind === 'agent' && department
          ? paths.join(
              paths.dirname(department.folderPath),
              '成员',
              studioWorkspaceSegment(location.name, location.id, length)
            )
          : studioWorkspacePath(root, platform, location, length)
      const reservedPath = location.kind === 'department' ? paths.dirname(path) : path
      if (
        (await filesystem.inspect(path)) === 'missing' &&
        (reservedPath === path || (await filesystem.inspect(reservedPath)) === 'missing') &&
        !this.registeredPath(path, location)
      ) {
        return path
      }
      if (location.kind === 'chief') {
        break
      }
    }
    throw new Error('studio_workspace_path_conflict')
  }

  private async prepare(
    owner: StudioWorkspaceOwner,
    location: StudioWorkspaceLocation
  ): Promise<FolderWorkspace> {
    const { store, root, connectionId, filesystem, platform } = this.deps
    const existing = this.findOwned(owner)
    const department =
      location.kind === 'agent'
        ? await this.ensure(
            { kind: 'department', id: location.department.id },
            { kind: 'department', ...location.department }
          )
        : null
    let workspace = existing
    for (let attempt = 0; !workspace && attempt < 15; attempt += 1) {
      const candidate = await this.availablePath(location, department)
      workspace = this.findOwned(owner)
      if (workspace) {
        break
      }
      // Recheck after asynchronous filesystem probes; reserve without another await.
      if (this.registeredPath(candidate, location)) {
        continue
      }
      let group = department
        ? store.getProjectGroups().find((row) => row.id === department.projectGroupId)
        : store
            .getProjectGroups()
            .find((row) => row.parentPath === root && (row.connectionId ?? null) === connectionId)
      if (department && !group) {
        throw new Error('studio_workspace_parent_unavailable')
      }
      if (!group) {
        group = store.createProjectGroup({
          name: 'Agent Studio',
          parentPath: root,
          connectionId,
          createdFrom: 'manual'
        })
      }
      // The reservation survives a crash between mkdir and final catalog persistence.
      workspace = store.createFolderWorkspace({
        projectGroupId: group.id,
        name: location.kind === 'chief' ? '总管' : location.name,
        folderPath: candidate,
        connectionId,
        studioOwner: owner,
        studioSetup: 'preparing',
        creatorProvenance: { kind: 'host' }
      })
      this.changed()
    }
    if (!workspace) {
      throw new Error('studio_workspace_path_conflict')
    }
    if (workspace.studioSetup === 'ready') {
      if ((await filesystem.inspect(workspace.folderPath)) !== 'directory') {
        throw new Error('studio_workspace_registered_path_unavailable')
      }
      return workspace
    }
    try {
      const paths = platform === 'win32' ? win32 : posix
      const registeredGroup = store
        .getProjectGroups()
        .find((row) => row.id === workspace.projectGroupId)
      const creationRoot = department
        ? paths.dirname(department.folderPath)
        : registeredGroup?.parentPath
      if (!creationRoot) {
        throw new Error('studio_workspace_parent_unavailable')
      }
      const relative = paths.relative(creationRoot, workspace.folderPath)
      if (!relative || relative.startsWith('..') || paths.isAbsolute(relative)) {
        throw new Error('studio_workspace_outside_root')
      }
      const ancestors = [creationRoot]
      for (const segment of relative.split(paths.sep)) {
        ancestors.push(paths.join(ancestors.at(-1)!, segment))
      }
      for (const path of ancestors) {
        const status = await filesystem.inspect(path)
        if (status === 'other') {
          throw new Error('studio_workspace_path_not_directory')
        }
        if (status === 'missing') {
          await filesystem.mkdir(path)
        }
      }
      const ready = store.updateFolderWorkspace(workspace.id, { studioSetup: 'ready' })
      if (!ready) {
        throw new Error('studio_workspace_registration_lost')
      }
      this.changed()
      return ready
    } catch (error) {
      store.updateFolderWorkspace(workspace.id, { studioSetup: 'failed' })
      this.changed()
      throw error
    }
  }
}
