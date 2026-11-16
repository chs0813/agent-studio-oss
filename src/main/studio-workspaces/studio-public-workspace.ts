import { posix, win32 } from 'node:path'
import type { StudioDirectoryFilesystem, StudioFolderWorkspaces } from './studio-folder-workspaces'

/** Registers one public folder on the caller's execution host, using the original catalog. */
export async function ensureStudioPublicWorkspace(
  catalog: StudioFolderWorkspaces,
  filesystem: StudioDirectoryFilesystem,
  platform: 'posix' | 'win32'
) {
  const workspace = await catalog.ensure(
    { kind: 'public', id: 'public' },
    { kind: 'public', id: 'public', name: '公共' }
  )
  const paths = platform === 'win32' ? win32 : posix
  for (const child of ['品牌', '模板', '素材库']) {
    const path = paths.join(workspace.folderPath, child)
    const state = await filesystem.inspect(path)
    if (state === 'other') {
      throw new Error('studio_public_child_not_directory')
    }
    if (state === 'missing') {
      await filesystem.mkdir(path)
    }
  }
  return workspace
}
