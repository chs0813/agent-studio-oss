import { mkdtemp, mkdir, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { studioLocalFilesystem } from './studio-local-filesystem'

it('creates a configured root with missing parent directories and rejects a symlink target', async () => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'studio-local-dir-')))
  try {
    const root = join(directory, 'Documents', 'Agent Studio')
    await studioLocalFilesystem.mkdir(root)
    expect(await studioLocalFilesystem.inspect(root)).toBe('directory')
    const target = join(directory, 'target')
    const link = join(directory, 'link')
    await mkdir(target)
    await symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir')
    await expect(studioLocalFilesystem.mkdir(link)).rejects.toThrow(
      'studio_workspace_path_not_directory'
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
