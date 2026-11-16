import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Store } from '../persistence'
import { mutateExternalTaskComment } from './external-task-comment-mutation'
import { mutateExternalTaskState } from './external-task-state-mutation'
import type { StudioExternalWritebackAttempt } from '../../shared/studio-external-task-writeback'
const mocks = vi.hoisted(() => ({
  scope: vi.fn(),
  githubComment: vi.fn(),
  gitlabComment: vi.fn(),
  gitlabMr: vi.fn(),
  githubIssue: vi.fn(),
  githubPr: vi.fn(),
  jira: vi.fn()
}))
vi.mock('./external-task-source-scope', () => ({ externalTaskSourceScope: mocks.scope }))
vi.mock('../project-runtime-git-options', () => ({
  getLocalProjectWorktreeGitOptions: () => ({ wslDistro: 'Ubuntu' })
}))
vi.mock('../github/issue-comment', () => ({ addIssueComment: mocks.githubComment }))
vi.mock('../gitlab/issues', () => ({ addIssueComment: mocks.gitlabComment }))
vi.mock('../gitlab/client', () => ({ addMRComment: mocks.gitlabMr }))
vi.mock('../github/issue-update', () => ({ updateIssue: mocks.githubIssue }))
vi.mock('../github/client/update/pr-state', () => ({ updatePRState: mocks.githubPr }))
vi.mock('../jira/jira-issue-mutations', () => ({
  addIssueComment: mocks.jira,
  updateIssue: mocks.jira
}))
const folders: string[] = []
afterEach(() => {
  folders.splice(0).forEach((p) => rmSync(p, { recursive: true, force: true }))
  vi.clearAllMocks()
})
function fixture() {
  const path = mkdtempSync(join(tmpdir(), 'external-provider-'))
  folders.push(path)
  const store = new Store({ dataFile: join(path, 'state.json') })
  const identity = {
    provider: 'github' as const,
    host: 'ghe.example',
    owner: 'test',
    repo: 'acceptance'
  }
  const repo = {
    id: 'repo',
    path: '/remote/repo',
    displayName: 'Test',
    badgeColor: 'blue',
    addedAt: 1,
    connectionId: 'ssh-owner'
  }
  mocks.scope.mockReturnValue({ repo, identity })
  const attempt: StudioExternalWritebackAttempt = {
    action: {
      kind: 'external_task_writeback',
      ticketId: 'ticket',
      attemptId: '550e8400-e29b-41d4-a716-446655440000',
      roomId: 'room',
      sourceHash: '0'.repeat(64),
      deliveryHash: '0'.repeat(64),
      actionHash: '0'.repeat(64)
    },
    source: {
      kind: 'external_issue',
      context: {
        kind: 'task-source',
        provider: 'github',
        projectId: 'source-project',
        hostId: 'ssh:ssh-owner',
        repoId: 'repo',
        providerIdentity: identity
      },
      item: { kind: 'issue', id: '7' },
      providerItemId: 'immutable',
      url: 'https://ghe.example/test/acceptance/issues/7'
    },
    intent: { kind: 'comment', summary: 'Approved' },
    body: 'Approved marker',
    status: 'sending',
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    approvalDecisionId: 'original-decision'
  }
  return { store, attempt }
}
it('binds GitHub comment and explicit status target to original SSH/enterprise/WSL owners', async () => {
  const { store, attempt } = fixture()
  await mutateExternalTaskComment(store, attempt, null)
  expect(mocks.githubComment).toHaveBeenCalledWith(
    '/remote/repo',
    7,
    'Approved marker',
    'ssh-owner',
    { owner: 'test', repo: 'acceptance', host: 'ghe.example' },
    { wslDistro: 'Ubuntu' }
  )
  mocks.githubIssue.mockResolvedValue({ ok: true })
  await expect(
    mutateExternalTaskState(store, { ...attempt, intent: { kind: 'set_state', stateId: 'closed' } })
  ).resolves.toEqual({ accepted: true })
  expect(mocks.githubIssue).toHaveBeenCalledWith(
    '/remote/repo',
    7,
    { state: 'closed' },
    'ssh-owner',
    { wslDistro: 'Ubuntu' },
    { owner: 'test', repo: 'acceptance', host: 'ghe.example' }
  )
})
it('keeps GitLab MR argument order, selected project host including port, and SSH owner', async () => {
  const { store, attempt } = fixture()
  const identity = {
    provider: 'gitlab' as const,
    webUrl: 'https://gitlab.example:8443/group/repo',
    namespace: 'group',
    project: 'repo',
    projectId: 'group/repo'
  }
  attempt.source = {
    ...attempt.source,
    item: { kind: 'pull_request', id: '8' },
    context: { ...attempt.source.context, provider: 'gitlab', providerIdentity: identity }
  }
  mocks.scope.mockReturnValue({
    repo: { path: '/remote/repo', connectionId: 'ssh-owner', issueSourcePreference: 'origin' },
    identity
  })
  await mutateExternalTaskComment(store, attempt, null)
  expect(mocks.gitlabMr).toHaveBeenCalledWith(
    '/remote/repo',
    8,
    'Approved marker',
    'origin',
    'ssh-owner',
    { host: 'gitlab.example:8443', path: 'group/repo' },
    { wslDistro: 'Ubuntu' }
  )
})
it('routes Linear through its stable original writeId owner without borrowing a repo scope', async () => {
  const { store, attempt } = fixture()
  attempt.source.context = {
    kind: 'task-source',
    provider: 'linear',
    projectId: 'account-backed-task-source',
    hostId: 'local',
    providerIdentity: { provider: 'linear', workspaceId: 'workspace' }
  }
  const linearIssueAddComment = vi.fn(async () => {
    throw new Error('unconfirmed')
  })
  await expect(
    mutateExternalTaskComment(store, attempt, { linearIssueAddComment })
  ).rejects.toThrow('unconfirmed')
  expect(linearIssueAddComment).toHaveBeenCalledWith({
    input: '7',
    workspaceId: 'workspace',
    body: 'Approved marker',
    writeId: attempt.action.attemptId
  })
  expect(mocks.scope).not.toHaveBeenCalled()
})
