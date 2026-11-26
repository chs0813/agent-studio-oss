import { requireSshFilesystemProvider } from '../providers/ssh-filesystem-dispatch'
import type { StudioDirectoryFilesystem } from './studio-folder-workspaces'

/** Re-resolve the original provider after reconnect instead of pinning a dead transport. */
export function studioSshFilesystem(connectionId: string): StudioDirectoryFilesystem {
  const inspect: StudioDirectoryFilesystem['inspect'] = async (path) => {
    const provider = requireSshFilesystemProvider(connectionId)
    if (!provider.lstat) {
      throw new Error('studio_remote_lstat_unavailable')
    }
    try {
      const stat = await provider.lstat(path)
      return stat.type === 'directory' ? 'directory' : 'other'
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error) {
        if (error.code === 'ENOENT') {
          return 'missing'
        }
        if (error.code === 'ENOTDIR') {
          return 'other'
        }
      }
      throw error
    }
  }
  return {
    inspect,
    realpath: (path) => requireSshFilesystemProvider(connectionId).realpath(path),
    mkdir: async (path) => {
      try {
        await requireSshFilesystemProvider(connectionId).createDirNoClobber(path)
      } catch (error) {
        if (
          typeof error !== 'object' ||
          error === null ||
          !('code' in error) ||
          error.code !== 'EEXIST'
        ) {
          throw error
        }
        if ((await inspect(path)) !== 'directory') {
          throw new Error('studio_workspace_path_not_directory')
        }
      }
    }
  }
}
