import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import { getProjectIdentityKey } from '../../shared/project-host-setup-projection'
import { departmentDirectory } from '../studio-tickets/studio-ticket.fixture'
import { assertStudioAgentMigrationRegistration } from './studio-agent-workspace-registration'
import { prepareStudioAgentWorkspace } from './studio-agent-workspace-preparation'
import { studioLocalFilesystem } from './studio-local-filesystem'
import { resolveStudioProjectSubfolder, studioProjectSubfolder } from './studio-project-subfolder'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function project() {
  const root = mkdtempSync(join(tmpdir(), 'studio-subfolder-'))
  roots.push(root)
  for (const task of ['wt-D6', 'wt-D7']) {
    mkdirSync(join(root, task, 'backend'), { recursive: true })
  }
  const repo = { id: 'yongan', path: root, displayName: '永安', badgeColor: 'blue', addedAt: 0 }
  const base = departmentDirectory()
  const directory: ManagedAgentDirectorySnapshot = {
    ...base,
    organizationUnits: (base.organizationUnits ?? []).map((unit) =>
      unit.id === 'dev' ? { ...unit, projectId: getProjectIdentityKey(repo) } : unit
    )
  }
  const projectWorkspace = getRepoMainWorktreeId(repo)
  const store = {
    getManagedAgentDirectory: () => directory,
    getRepos: () => [repo],
    getFolderWorkspaces: () => [],
    getProjectGroups: () => [],
    getWorktreeMeta: () => undefined
  }
  const deps = {
    store,
    workspaces: () => ({
      directories: {
        ensure: () => Promise.reject(new Error('no member folder expected'))
      },
      filesystem: studioLocalFilesystem,
      platform: process.platform
    }),
    worktrees: { ensure: () => Promise.reject(new Error('no worktree expected')) }
  }
  const identity = {
    instance: {
      id: 'eng',
      displayName: 'eng',
      system: 'codex' as const,
      workspaceId: projectWorkspace,
      workspacePath: root,
      createdAt: '',
      lastOpenedAt: null,
      tabId: null
    },
    assignments: [{ projectId: null, roleIds: ['dev-eng'], responsibilities: '' }]
  }
  return { root, repo, store, deps, identity, projectWorkspace }
}

describe('a member working in a folder of the department project', () => {
  it('resolves relative and absolute folders inside the project and refuses ones outside', () => {
    expect(studioProjectSubfolder('/p/yongan', 'wt-D6')).toBe('/p/yongan/wt-D6')
    expect(studioProjectSubfolder('/p/yongan', '/p/yongan/wt-D7/')).toBe('/p/yongan/wt-D7')
    expect(studioProjectSubfolder('/p/yongan', '.')).toBe('/p/yongan')
    expect(studioProjectSubfolder('/p/yongan', '../other')).toBeNull()
    expect(studioProjectSubfolder('/p/yongan', '/p/yongan-copy')).toBeNull()
    expect(studioProjectSubfolder('C:\\p\\yongan', 'wt-D6')).toBe('C:\\p\\yongan\\wt-D6')
    expect(studioProjectSubfolder('C:\\p\\yongan', 'D:\\x')).toBeNull()
  })

  it('keeps the project workspace and narrows the working folder, so members run in parallel', async () => {
    const f = project()
    const prepare = (path: string) =>
      prepareStudioAgentWorkspace(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test double supplies only the store/workspace members preparation reads.
        f.deps as never,
        f.identity,
        { kind: 'project-subfolder', departmentId: 'dev', path }
      )
    await expect(prepare('wt-D6')).resolves.toEqual({
      workspaceId: f.projectWorkspace,
      workspacePath: join(f.root, 'wt-D6')
    })
    await expect(prepare(join(f.root, 'wt-D7'))).resolves.toEqual({
      workspaceId: f.projectWorkspace,
      workspacePath: join(f.root, 'wt-D7')
    })
    await expect(prepare('wt-D9')).rejects.toThrow('studio_project_subfolder_not_found')
    await expect(prepare('../escape')).rejects.toThrow('studio_project_subfolder_outside_project')
  })

  it('lets the commit guard accept a folder inside a still-added project only', () => {
    const f = project()
    const commit = (workspacePath: string) => ({
      expectedRevision: 0,
      expectedHostId: 'local',
      source: f.identity.instance,
      target: { workspaceId: f.projectWorkspace, workspacePath }
    })
    expect(() =>
      assertStudioAgentMigrationRegistration(f.store, commit(join(f.root, 'wt-D6')))
    ).not.toThrow()
    expect(() =>
      assertStudioAgentMigrationRegistration(f.store, commit(join(tmpdir(), 'elsewhere')))
    ).toThrow('studio_agent_workspace_target_changed')
  })

  it('accepts the real path of a folder when the project was added through a symbolic link', async () => {
    const f = project()
    const real = realpathSync(f.root)
    const link = join(mkdtempSync(join(tmpdir(), 'studio-subfolder-link-')), 'project')
    roots.push(link, join(link, '..'))
    symlinkSync(real, link)
    const realpath = studioLocalFilesystem.realpath
    await expect(resolveStudioProjectSubfolder(link, join(real, 'wt-D6'), realpath)).resolves.toBe(
      join(link, 'wt-D6')
    )
    await expect(resolveStudioProjectSubfolder(real, join(link, 'wt-D7'), realpath)).resolves.toBe(
      join(real, 'wt-D7')
    )
    await expect(resolveStudioProjectSubfolder(link, tmpdir(), realpath)).resolves.toBeNull()
    await expect(
      resolveStudioProjectSubfolder(link, join(real, 'wt-D6'), undefined)
    ).resolves.toBeNull()
  })
})
