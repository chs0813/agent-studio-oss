import { lstat, mkdir, realpath } from 'node:fs/promises'
import type { StudioDirectoryFilesystem } from './studio-folder-workspaces'

export const studioLocalFilesystem: StudioDirectoryFilesystem = {
  realpath: (path) => realpath(path),
  mkdir: async (path) => {
    try {
      await mkdir(path, { recursive: true })
    } catch (error) {
      if (!(error instanceof Error) || !('code' in error) || error.code !== 'EEXIST') {
        throw error
      }
    }
    const stat = await lstat(path)
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error('studio_workspace_path_not_directory')
    }
  },
  inspect: async (path) => {
    try {
      const stat = await lstat(path)
      return stat.isDirectory() && !stat.isSymbolicLink() ? 'directory' : 'other'
    } catch (error) {
      if (error instanceof Error && 'code' in error) {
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
}
