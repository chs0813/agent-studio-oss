// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  N8nReviewTaskApi,
  N8nReviewTaskDraft,
  N8nReviewTaskOptions
} from '../../../../shared/workflow-n8n-review-task'
import { N8nReviewTaskForm } from './N8nReviewTaskForm'
const { updateProject } = vi.hoisted(() => ({ updateProject: vi.fn() }))

vi.mock('@/store', () => {
  const state = {
    worktreesByRepo: {
      repo: [
        {
          id: 'repo::base',
          displayName: 'Code base',
          path: '/code',
          repoId: 'repo',
          hostId: 'local'
        }
      ]
    },
    repos: [],
    projectGroups: [],
    projects: [],
    updateProject,
    folderWorkspaces: [
      { id: 'local', name: 'Task folder', folderPath: '/task', executionHostId: 'local' },
      { id: 'remote', name: 'Remote folder', folderPath: '/remote', executionHostId: 'ssh:remote' }
    ]
  }
  return {
    useAppStore: Object.assign((selector: (input: typeof state) => unknown) => selector(state), {
      getState: () => state
    })
  }
})

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(() => {
  cleanup()
  updateProject.mockReset()
})
function fixture(draft?: N8nReviewTaskDraft) {
  const options: N8nReviewTaskOptions = {
    projects: [{ id: 'project', name: 'Project A' }],
    rooms: [
      {
        id: 'room',
        title: 'Room A',
        members: ['one', 'two', 'three'].map((id) => ({
          id,
          name: id,
          system: 'codex',
          available: true,
          coordinatorAvailable: true
        }))
      },
      { id: 'room-b', title: 'Room B', members: [] }
    ]
  }
  const create = vi.fn<N8nReviewTaskApi['create']>().mockRejectedValue(new Error('temporary'))
  const api: N8nReviewTaskApi = { create, list: vi.fn(), options: vi.fn(), resume: vi.fn() }
  const onCreated = vi.fn()
  render(<N8nReviewTaskForm api={api} options={options} onCreated={onCreated} draft={draft} />)
  return { create, onCreated }
}
function select(label: string, name: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }))
  fireEvent.click(screen.getByRole('option', { name }))
}
function prepare() {
  select('Project', 'Project A')
  select('Room', 'Room A')
  select('Executor', 'one (codex)')
  select('Reviewer', 'two (codex)')
  select('Coordinator', 'three (codex)')
  fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Report task' } })
  fireEvent.change(screen.getByLabelText('Assigned work'), { target: { value: 'Write report' } })
  fireEvent.change(screen.getByLabelText('Review criteria'), { target: { value: 'Check sources' } })
}
describe('explicit project review assignments', () => {
  it('prefills the prepared workshop task without authorizing execution', () => {
    const { create } = fixture({
      title: 'Prepared film',
      prompt: 'Produce the approved script',
      reviewCriteria: 'Verify the source artifacts',
      executorAgentId: 'one'
    })
    expect(screen.getByLabelText('Task title')).toHaveProperty('value', 'Prepared film')
    expect(screen.getByLabelText('Assigned work')).toHaveProperty(
      'value',
      'Produce the approved script'
    )
    expect(screen.getByLabelText('Review criteria')).toHaveProperty(
      'value',
      'Verify the source artifacts'
    )
    expect(screen.getByRole('checkbox').getAttribute('aria-checked')).toBe('false')
    expect(create).not.toHaveBeenCalled()
  })

  it('hides Git-only isolation when a folder workspace is selected', () => {
    fixture()
    prepare()
    select('Execution workspace', 'Code base · local')
    select('Task workspace mode', 'Create independent worktree')
    select('Execution workspace', 'Task folder · local')
    fireEvent.click(screen.getByRole('combobox', { name: 'Task workspace mode' }))
    expect(screen.queryByRole('option', { name: 'Create independent worktree' })).toBeNull()
    expect(screen.getByRole('option', { name: 'Use selected workspace' })).toBeTruthy()
  })

  it('saves and clears project policy through the original project update owner, then submits independent Git task choices', async () => {
    updateProject.mockResolvedValue(true)
    const f = fixture()
    prepare()
    select('Execution workspace', 'Code base · local')
    select('Task workspace mode', 'Create independent worktree')
    fireEvent.change(screen.getByLabelText('Base branch (optional)'), {
      target: { value: 'release' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save as project default' }))
    await waitFor(() =>
      expect(updateProject).toHaveBeenCalledWith('project', {
        taskWorkspacePolicy: {
          executorWorkspaceId: 'repo::base',
          mode: 'isolated_worktree',
          baseBranch: 'release'
        }
      })
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Clear project default' }).hasAttribute('disabled')
      ).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'Clear project default' }))
    await waitFor(() =>
      expect(updateProject).toHaveBeenCalledWith('project', { taskWorkspacePolicy: null })
    )
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm assignments and start' }))
    await screen.findByRole('alert')
    expect(f.create.mock.calls[0]?.[0]).toMatchObject({
      executorWorkspaceId: 'repo::base',
      workspaceMode: 'isolated_worktree',
      baseBranch: 'release'
    })
  })
  it('requires operator authorization and submits stable Agent IDs, never model or role-authentication claims', async () => {
    const f = fixture()
    prepare()
    const button = screen.getByRole('button', { name: 'Confirm assignments and start' })
    expect(button.hasAttribute('disabled')).toBe(true)
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(button)
    await screen.findByRole('alert')
    expect(f.create).toHaveBeenCalledWith({
      projectId: 'project',
      roomId: 'room',
      title: 'Report task',
      prompt: 'Write report',
      reviewCriteria: 'Check sources',
      executorAgentId: 'one',
      reviewerAgentId: 'two',
      coordinatorAgentId: 'three',
      maxRework: 2,
      authorizeCoordinator: true,
      idempotencyKey: expect.any(String)
    })
    await waitFor(() => expect(button.hasAttribute('disabled')).toBe(false))
    fireEvent.click(button)
    await waitFor(() => expect(f.create).toHaveBeenCalledTimes(2))
    expect(f.create.mock.calls[0]?.[0].idempotencyKey).toBe(
      f.create.mock.calls[1]?.[0].idempotencyKey
    )
  })

  it('rejects overlapping roles and clears roles when switching Rooms', async () => {
    const f = fixture()
    prepare()
    select('Reviewer', 'one (codex)')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm assignments and start' }))
    await screen.findByRole('alert')
    expect(f.create).not.toHaveBeenCalled()
    select('Room', 'Room B')
    expect(screen.getByRole('combobox', { name: 'Executor' }).textContent).toContain('Choose')
    expect(screen.getByRole('combobox', { name: 'Coordinator' }).textContent).toContain('Choose')
  })

  it('selects registered local execution and review workspaces without sending paths or hosts', async () => {
    const f = fixture()
    prepare()
    select('Execution workspace', 'Task folder · local')
    select('Review workspace', 'Task folder · local')
    fireEvent.click(screen.getByRole('combobox', { name: 'Review workspace' }))
    expect(screen.queryByRole('option', { name: 'Remote folder · ssh:remote' })).toBeNull()
    fireEvent.click(screen.getByRole('option', { name: 'Task folder · local' }))
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm assignments and start' }))
    await screen.findByRole('alert')
    expect(f.create.mock.calls[0]?.[0]).toMatchObject({
      executorWorkspaceId: 'folder:local',
      reviewerWorkspaceId: 'folder:local'
    })
    expect(Object.keys(f.create.mock.calls[0]![0])).not.toContain('cwd')
    expect(Object.keys(f.create.mock.calls[0]![0])).not.toContain('executionHostId')
  })
})
