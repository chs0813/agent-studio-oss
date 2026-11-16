import { describe, expect, it } from 'vitest'
import { win32, posix } from 'node:path'
import type { Store } from '../persistence'
import type { FolderWorkspace } from '../../shared/folder-workspace-types'
import { createProjectGroup } from '../../shared/project-groups'
import { normalizeFolderWorkspaces } from '../../shared/folder-workspaces'
import { StudioWorkspaceOwnerSchema } from '../../shared/studio-workspace-owner'
import { StudioFolderWorkspaces } from './studio-folder-workspaces'
import { ensureStudioPublicWorkspace } from './studio-public-workspace'

function fixture(platform: 'posix' | 'win32', connectionId: string | null = null) {
  const paths = platform === 'win32' ? win32 : posix
  const root = platform === 'win32' ? 'C:\\Studio' : '/studio'
  const folders: FolderWorkspace[] = []
  const groups = [
    createProjectGroup({
      name: 'Studio',
      parentPath: root,
      connectionId,
      createdFrom: 'manual',
      tabOrder: 0
    })
  ]
  const directories = new Set<string>([root])
  const blocked = new Set<string>()
  const filesystem = {
    inspect: async (path: string) =>
      blocked.has(path)
        ? ('other' as const)
        : directories.has(path)
          ? ('directory' as const)
          : ('missing' as const),
    mkdir: async (path: string) => {
      directories.add(path)
    }
  }
  const store = {
    getFolderWorkspaces: () => folders,
    getProjectGroups: () => groups,
    createProjectGroup: (input: Parameters<Store['createProjectGroup']>[0]) => {
      const group = createProjectGroup({ ...input, tabOrder: groups.length })
      groups.push(group)
      return group
    },
    createFolderWorkspace: (input: Parameters<Store['createFolderWorkspace']>[0]) => {
      const row = normalizeFolderWorkspaces(
        [{ ...input, id: `folder-${folders.length}` }],
        groups
      )[0]
      if (!row) {
        throw new Error('invalid test folder')
      }
      folders.push(row)
      return row
    },
    updateFolderWorkspace: (id: string, changes: Parameters<Store['updateFolderWorkspace']>[1]) => {
      const row = folders.find((folder) => folder.id === id)
      if (!row) {
        return null
      }
      Object.assign(row, changes)
      return row
    }
  }
  const registry = new StudioFolderWorkspaces({ store, root, platform, connectionId, filesystem })
  const ensure = () => ensureStudioPublicWorkspace(registry, filesystem, platform)
  return { paths, root, folders, groups, directories, blocked, registry, ensure }
}

describe('Studio public folder registration', () => {
  it.each(['posix', 'win32'] as const)(
    'uses the original catalog and stable identity on %s',
    async (platform) => {
      const f = fixture(platform)
      const first = await f.ensure()
      const second = await f.ensure()
      expect(first.id).toBe(second.id)
      expect(f.folders).toHaveLength(1)
      expect(first).toMatchObject({
        studioOwner: { kind: 'public', id: 'public' },
        studioSetup: 'ready',
        folderPath: f.paths.join(f.root, '公共')
      })
      for (const child of ['品牌', '模板', '素材库']) {
        expect(f.directories.has(f.paths.join(first.folderPath, child))).toBe(true)
      }
      expect(
        normalizeFolderWorkspaces(JSON.parse(JSON.stringify(f.folders)), f.groups)[0]?.studioOwner
      ).toEqual({ kind: 'public', id: 'public' })
    }
  )
  it('registers an existing unregistered directory without deleting or moving its contents', async () => {
    const f = fixture('posix')
    f.directories.add('/studio/公共')
    f.directories.add('/studio/公共/原有资料')
    await f.ensure()
    expect(f.directories.has('/studio/公共/原有资料')).toBe(true)
  })
  it('uses the supplied SSH host catalog/filesystem and rejects file collisions', async () => {
    const f = fixture('posix', 'ssh-host')
    f.blocked.add('/studio/公共')
    await expect(f.ensure()).rejects.toThrow()
    expect(f.folders).toHaveLength(0)
    f.blocked.clear()
    const folder = await f.ensure()
    expect(folder.connectionId).toBe('ssh-host')
    f.blocked.add('/studio/公共/品牌')
    await expect(f.ensure()).rejects.toThrow()
    f.blocked.clear()
    expect((await f.ensure()).id).toBe(folder.id)
  })
  it('restricts the public owner to a single stable ID without changing existing owners', () => {
    expect(StudioWorkspaceOwnerSchema.safeParse({ kind: 'public', id: 'other' }).success).toBe(
      false
    )
    for (const kind of ['agent', 'department', 'collaboration']) {
      expect(StudioWorkspaceOwnerSchema.safeParse({ kind, id: 'existing' }).success).toBe(true)
    }
  })
})
