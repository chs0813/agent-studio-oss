import { expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { Project, ProjectHostSetup } from '../../shared/project-types'
import type { Repo } from '../../shared/repo-types'
import type { WorktreeMeta } from '../../shared/worktree/meta-types'
import type { FolderWorkspace } from '../../shared/folder-workspace-types'
import { studioSessionProject, type StudioSessionProjectSource } from './studio-session-project'

const repo: Repo = { id: 'r', path: '/code', displayName: 'R', badgeColor: '', addedAt: 0 }
const project: Project = {
  id: 'p',
  displayName: 'P',
  badgeColor: '',
  sourceRepoIds: ['r'],
  createdAt: 0,
  updatedAt: 0
}
const setup: ProjectHostSetup = {
  id: 's',
  projectId: 'p',
  hostId: 'local',
  repoId: 'r',
  path: '/code',
  displayName: 'S',
  setupState: 'ready',
  setupMethod: 'legacy-repo',
  createdAt: 0,
  updatedAt: 0
}
const agent: ManagedAgentInstance = {
  id: 'a',
  system: 'codex',
  displayName: 'A',
  workspaceId: 'r::/code',
  workspacePath: '/code',
  createdAt: '',
  lastOpenedAt: null,
  tabId: null
}
const binding: NativeSessionBinding = {
  agent: 'codex',
  sessionId: 'sid',
  managedAgentId: 'a',
  cwd: '/code'
}
function fixture() {
  const meta: Record<string, WorktreeMeta> = {}
  const setups = [setup]
  const source: StudioSessionProjectSource = {
    getRepos: () => [repo],
    getProjects: () => [project],
    getProjectHostSetups: () => setups,
    getWorktreeMeta: (id) => meta[id],
    getAllWorktreeMeta: () => meta,
    getFolderWorkspaces: () => [],
    getProjectGroups: () => []
  }
  return { source, meta, setups }
}

it('uses the authoritative workspace and current cwd, never profile project assignments', () => {
  const f = fixture()
  expect(studioSessionProject(binding, agent, f.source)).toBe('p')
  expect(studioSessionProject({ ...binding, cwd: '/other' }, agent, f.source)).toBeNull()
  expect(studioSessionProject(binding, { ...agent, system: 'claude' }, f.source)).toBeNull()
  f.setups.push({ ...setup, id: 'ambiguous' })
  expect(studioSessionProject(binding, agent, f.source)).toBeNull()
})

it('resolves isolated task worktrees only from local host catalog rows', () => {
  const f = fixture()
  const task = { ...binding, cwd: '/task' }
  expect(studioSessionProject(task, agent, f.source)).toBeNull()
  const taskMeta: WorktreeMeta = {
    projectId: 'p',
    projectHostSetupId: 's',
    hostId: 'ssh:box',
    displayName: '',
    comment: '',
    linkedIssue: null,
    linkedPR: null,
    linkedLinearIssue: null,
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0
  }
  f.meta['r::/task'] = taskMeta
  expect(studioSessionProject(task, agent, f.source)).toBeNull()
  f.meta['r::/task'] = { ...taskMeta, hostId: 'local' }
  expect(studioSessionProject(task, agent, f.source)).toBe('p')
  expect(studioSessionProject(task, { ...agent, disabled: true }, f.source)).toBeNull()
})

it('uses the registered department owner for a personal folder, without inventing Git membership', () => {
  const f = fixture()
  const department: FolderWorkspace = {
    id: 'dept',
    projectGroupId: 'group',
    name: 'Dev',
    folderPath: '/studio/dev',
    executionHostId: 'local',
    studioSetup: 'ready',
    studioOwner: { kind: 'department', id: 'dev' },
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
  const personal: FolderWorkspace = {
    ...department,
    id: 'personal',
    folderPath: '/studio/dev/a',
    studioOwner: { kind: 'agent', id: 'a' }
  }
  const folders = [department, personal]
  f.source.getFolderWorkspaces = () => folders
  const member = { ...agent, workspaceId: 'folder:personal', workspacePath: personal.folderPath }
  const own = { ...binding, cwd: personal.folderPath }
  const units = [
    { id: 'dev', kind: 'department' as const, name: 'Dev', parentId: null, projectId: 'p' }
  ]
  expect(studioSessionProject(own, member, f.source, units)).toBe('p')
  expect(studioSessionProject(own, member, f.source)).toBeNull()
  personal.studioOwner = { kind: 'agent', id: 'someone-else' }
  expect(studioSessionProject(own, member, f.source, units)).toBeNull()
  personal.studioOwner = { kind: 'agent', id: 'a' }
  department.studioSetup = 'preparing'
  expect(studioSessionProject(own, member, f.source, units)).toBeNull()
})
