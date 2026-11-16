import { expect, it, vi } from 'vitest'
import type { Store } from '../persistence'
import type { FolderWorkspace } from '../../shared/folder-workspace-types'
import { createProjectGroup } from '../../shared/project-groups'
import { StudioFolderWorkspaces } from './studio-folder-workspaces'

function fixture(connectionId: string | null = null) {
  const folders: FolderWorkspace[] = []
  const groups = [
    createProjectGroup({
      name: 'Studio',
      parentPath: '/studio',
      connectionId,
      createdFrom: 'manual',
      tabOrder: 0
    })
  ]
  const directories = new Set(['/studio'])
  const blocked = new Set<string>()
  const filesystem = {
    inspect: vi.fn(async (path: string) =>
      blocked.has(path)
        ? ('other' as const)
        : directories.has(path)
          ? ('directory' as const)
          : ('missing' as const)
    ),
    mkdir: vi.fn(async (path: string) => {
      directories.add(path)
    })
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
      const row: FolderWorkspace = {
        id: `folder-${folders.length}`,
        projectGroupId: input.projectGroupId,
        name: input.name ?? 'Studio',
        folderPath: input.folderPath ?? '/studio',
        connectionId: input.connectionId,
        studioOwner: input.studioOwner,
        studioSetup: input.studioSetup,
        linkedTask: null,
        comment: '',
        isArchived: false,
        isUnread: false,
        isPinned: false,
        sortOrder: 0,
        lastActivityAt: 0,
        createdAt: 0,
        updatedAt: 0
      }
      folders.push(row)
      return row
    },
    updateFolderWorkspace: (id: string, updates: Parameters<Store['updateFolderWorkspace']>[1]) => {
      const row = folders.find((item) => item.id === id)
      if (!row) {
        return null
      }
      Object.assign(row, updates)
      return row
    }
  }
  const service = (root = '/studio') =>
    new StudioFolderWorkspaces({
      store,
      root,
      platform: 'posix',
      connectionId,
      filesystem
    })
  return { service, folders, directories, blocked, filesystem, store }
}
const owner = { kind: 'department', id: 'unit-abcdef123456' } as const
const location = { ...owner, name: '开发部' }

it('previews the same collision-aware path without creating or reserving a workspace', async () => {
  const f = fixture()
  const service = f.service()
  const proposed = await service.preview(owner, location)
  expect(f.folders).toHaveLength(0)
  expect(f.filesystem.mkdir).not.toHaveBeenCalled()
  const created = await service.ensure(owner, location)
  expect(created.folderPath).toBe(proposed.folderPath)
  expect(await service.preview(owner, { ...location, name: '新名称' })).toEqual({
    folderPath: created.folderPath,
    workspaceId: created.id
  })
})

it('previews a personal directory without creating its department', async () => {
  const f = fixture()
  const service = f.service()
  const agent = { kind: 'agent', id: 'agent-preview' } as const
  const place = { ...agent, name: '开发者', department: { id: owner.id, name: location.name } }
  const proposed = await service.preview(agent, place)
  expect(f.folders).toHaveLength(0)
  expect(f.filesystem.mkdir).not.toHaveBeenCalled()
  expect((await service.ensure(agent, place)).folderPath).toBe(proposed.folderPath)
})

it('coalesces concurrent creates and preserves the registered path after rename', async () => {
  const f = fixture()
  const service = f.service()
  const [first, second] = await Promise.all([
    service.ensure(owner, location),
    service.ensure(owner, location)
  ])
  expect(first.id).toBe(second.id)
  expect(f.folders).toHaveLength(1)
  const renamed = await f.service().ensure(owner, { ...location, name: '工程部' })
  expect(renamed.folderPath).toBe(first.folderPath)
  expect(renamed.studioSetup).toBe('ready')
})

it('recovers the original reservation after a mkdir failure without a second folder', async () => {
  const f = fixture()
  f.filesystem.mkdir.mockRejectedValueOnce(new Error('host unavailable'))
  await expect(f.service().ensure(owner, location)).rejects.toThrow('host unavailable')
  expect(f.folders[0]?.studioSetup).toBe('failed')
  const original = f.folders[0]?.id
  const recovered = await f.service().ensure(owner, location)
  expect(recovered).toMatchObject({ id: original, studioSetup: 'ready' })
  expect(f.folders).toHaveLength(1)
})

it('recovers a reserved folder at its original root after the root setting changes', async () => {
  const f = fixture()
  f.filesystem.mkdir.mockRejectedValueOnce(new Error('host unavailable'))
  await expect(f.service().ensure(owner, location)).rejects.toThrow('host unavailable')
  const original = f.folders[0]?.folderPath
  const recovered = await f.service('/new-root').ensure(owner, location)
  expect(recovered.folderPath).toBe(original)
  expect(recovered.studioSetup).toBe('ready')
  expect(f.folders).toHaveLength(1)
  expect(f.directories.has('/new-root')).toBe(false)
})

it('does not claim an unregistered department directory whose shared leaf is missing', async () => {
  const f = fixture()
  f.directories.add('/studio/部门/开发部-abcdef12')
  const created = await f.service().ensure(owner, location)
  expect(created.folderPath).toBe('/studio/部门/开发部-abcdef123456/共享')
  expect(f.directories.has('/studio/部门/开发部-abcdef12/共享')).toBe(false)
})

it('does not claim existing leaf directories and refuses symlink-like ancestors', async () => {
  const f = fixture()
  f.directories.add('/studio/部门/开发部-abcdef12/共享')
  const created = await f.service().ensure(owner, location)
  expect(created.folderPath).toBe('/studio/部门/开发部-abcdef123456/共享')
  const other = fixture()
  other.blocked.add('/studio/部门')
  await expect(other.service().ensure(owner, location)).rejects.toThrow(
    'studio_workspace_path_not_directory'
  )
  expect(other.folders[0]?.studioSetup).toBe('failed')
})

it('keeps remote host attribution and rejects mismatched or ambiguous owners', async () => {
  const f = fixture('ssh-host')
  const created = await f.service().ensure(owner, location)
  expect(created.connectionId).toBe('ssh-host')
  f.folders.push({ ...created, id: 'duplicate' })
  await expect(f.service().ensure(owner, location)).rejects.toThrow(
    'studio_workspace_owner_conflict'
  )
  await expect(f.service().ensure(owner, { kind: 'chief' })).rejects.toThrow(
    'studio_workspace_owner_mismatch'
  )
})

it('uses the registered department path after its short name collides or changes', async () => {
  const f = fixture()
  f.directories.add('/studio/部门/开发部-abcdef12/共享')
  const department = await f.service().ensure(owner, location)
  const agent = await f.service().ensure(
    { kind: 'agent', id: 'agent-1' },
    {
      kind: 'agent',
      id: 'agent-1',
      name: '成员',
      department: { id: owner.id, name: '已改名部门' }
    }
  )
  expect(agent.folderPath.startsWith(department.folderPath.replace('/共享', '/成员/'))).toBe(true)
  expect(f.folders).toHaveLength(2)
})

it('does not recreate a missing previously-ready folder and present it as recovered data', async () => {
  const f = fixture()
  const folder = await f.service().ensure(owner, location)
  f.directories.delete(folder.folderPath)
  await expect(f.service().ensure(owner, location)).rejects.toThrow(
    'studio_workspace_registered_path_unavailable'
  )
  expect(f.directories.has(folder.folderPath)).toBe(false)
})

it('reserves colliding member short paths atomically in the original catalog', async () => {
  const f = fixture()
  const service = f.service()
  const department = { id: 'department', name: '研发' }
  const ids = ['aaaaaaaa-1111-1111-1111-111111111111', 'aaaaaaaa-2222-2222-2222-222222222222']
  const rows = await Promise.all(
    ids.map((id, index) =>
      service.ensure(
        { kind: 'agent', id },
        { kind: 'agent', id, name: index === 0 ? 'Dev/A' : 'Dev?A', department }
      )
    )
  )
  expect(new Set(rows.map((row) => row.folderPath)).size).toBe(2)
  expect(rows.map((row) => row.studioOwner?.id).sort()).toEqual(ids)
})

it('does not give two concurrent chief owners the same fixed directory', async () => {
  const f = fixture()
  const service = f.service()
  const results = await Promise.allSettled(
    ['chief-a', 'chief-b'].map((id) => service.ensure({ kind: 'agent', id }, { kind: 'chief' }))
  )
  expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1)
})
