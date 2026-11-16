// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkshopWorkflowTask } from './WorkshopWorkflowTask'
import { readWorkshopN8nPointer, saveWorkshopN8nPointer } from './workshop-n8n-pointer'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'
import type * as WorkshopTaskModule from './workshop-n8n-task'
import { sourceVideoPipelineFixture } from '../../../../shared/media/easel-source-video-pipeline.fixture'

const mocks = vi.hoisted(() => ({ start: vi.fn(), read: vi.fn(), draft: vi.fn() }))
vi.mock('./workshop-n8n-task', async (original) => ({
  ...(await original<typeof WorkshopTaskModule>()),
  startWorkshopN8nTask: mocks.start,
  readWorkshopN8nTask: mocks.read
}))
vi.mock('./workshop-skill-task', () => ({ stageWorkshopSkillTask: mocks.draft }))
vi.mock('../workflow-n8n/N8nExecutionControlsDialog', () => ({
  N8nExecutionControlsDialog: ({
    api,
    onChanged
  }: {
    api: { retryExecution: (id: string) => Promise<unknown> }
    onChanged: () => void
  }) => (
    <button
      onClick={async () => {
        await api.retryExecution('execution-1')
        onChanged()
      }}
    >
      Retry
    </button>
  )
}))
const pointer = {
  connectionId: 'a0baecb0-792b-4dab-894a-d0c57257d2a3',
  engineConnectionId: 'original-engine',
  workflowRunId: 'original-run'
}
const agent: ManagedAgentInstance = {
  id: 'writer',
  system: 'codex',
  displayName: 'Writer',
  workspaceId: 'workspace',
  workspacePath: '/workspace',
  createdAt: '2026-10-07T00:00:00Z',
  lastOpenedAt: null,
  tabId: null,
  providerSession: { key: 'session_id', id: 'existing' }
}
const api = {
  getStatus: vi.fn(),
  studioImports: { preview: vi.fn(), create: vi.fn() },
  runs: { start: vi.fn(), get: vi.fn() },
  executions: {
    getControls: vi.fn(),
    getOutputs: vi.fn(),
    cancel: vi.fn(),
    decide: vi.fn(),
    retry: vi.fn()
  }
}
function view(selected: ManagedAgentInstance | null = agent) {
  return render(
    <WorkshopWorkflowTask
      workshopKey="easel"
      workspaceId="workspace"
      prompt="Original private task"
      agent={selected}
      api={api}
    />
  )
}
beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  mocks.read.mockResolvedValue(null)
})
afterEach(cleanup)
describe('Workshop workflow entry', () => {
  it('prepares an Easel conversation draft without admitting a separate n8n workflow', async () => {
    render(
      <WorkshopWorkflowTask
        workshopKey="easel"
        workspaceId="workspace"
        prompt="Original private task"
        agent={agent}
        api={api}
        destination="studio-easel"
      />
    )
    expect(screen.queryByRole('button', { name: 'Run through n8n' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Prepare role draft' }))
    await waitFor(() =>
      expect(mocks.draft).toHaveBeenCalledExactlyOnceWith(
        agent,
        'Original private task',
        'studio-easel'
      )
    )
    expect(mocks.start).not.toHaveBeenCalled()
  })
  it('keeps reading the original pointer through crashed recovery and stops on its real success', async () => {
    vi.useFakeTimers()
    const original = { ...pointer, executionId: 'execution-1' }
    saveWorkshopN8nPointer('easel', 'workspace', original)
    const result = (status: string) => ({
      controls: {
        execution: { id: original.executionId, status },
        nativeTask: { state: 'none' },
        cancellationPending: false
      },
      outputs: null
    })
    mocks.read.mockResolvedValue(result('crashed'))
    let mounted
    try {
      await act(async () => {
        mounted = view()
      })
      expect(mocks.read).toHaveBeenCalledTimes(1)
      expect(
        screen.queryByRole('button', { name: 'Clear completed execution reference' })
      ).toBeNull()
      mocks.read.mockResolvedValue(result('waiting'))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000)
      })
      expect(mocks.read).toHaveBeenCalledTimes(2)
      expect(mocks.read).toHaveBeenLastCalledWith(api, original)
      expect(
        screen.queryByRole('button', { name: 'Clear completed execution reference' })
      ).toBeNull()
      mocks.read.mockResolvedValue(result('success'))
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000)
      })
      expect(mocks.read).toHaveBeenCalledTimes(3)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(9000)
      })
      expect(mocks.read).toHaveBeenCalledTimes(3)
      expect(readWorkshopN8nPointer('easel', 'workspace')).toEqual(original)
      expect(mocks.start).not.toHaveBeenCalled()
      expect(api.runs.start).not.toHaveBeenCalled()
      expect(api.executions.retry).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Clear completed execution reference' }))
      expect(readWorkshopN8nPointer('easel', 'workspace')).toBeNull()
    } finally {
      mounted?.unmount()
      vi.useRealTimers()
    }
  })

  it('passes the whole-film source to n8n and keeps Agent draft as planning only', async () => {
    const sourcePipeline = sourceVideoPipelineFixture()
    render(
      <WorkshopWorkflowTask
        workshopKey="easel"
        workspaceId="workspace"
        prompt="Whole-film resources"
        sourcePipeline={sourcePipeline}
        agent={agent}
        api={api}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Run through n8n' }))
    await waitFor(() =>
      expect(mocks.start).toHaveBeenCalledWith(
        api,
        agent,
        'Whole-film resources',
        expect.any(Function),
        sourcePipeline
      )
    )
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Prepare role draft' }).hasAttribute('disabled')
      ).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'Prepare role draft' }))
    await waitFor(() =>
      expect(mocks.draft).toHaveBeenCalledWith(
        agent,
        expect.stringContaining('不直接执行跨阶段制作')
      )
    )
  })
  it('requires an explicit selected existing Agent and a user action', async () => {
    const mounted = view(null)
    expect(screen.getByRole('button', { name: 'Run through n8n' }).hasAttribute('disabled')).toBe(
      true
    )
    mounted.unmount()
    view()
    expect(mocks.start).not.toHaveBeenCalled()
    mocks.start.mockImplementation(async (_api, chosen, prompt, save) => {
      expect(chosen).toEqual(agent)
      expect(prompt).toBe('Original private task')
      save(pointer)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Run through n8n' }))
    await waitFor(() => expect(mocks.start).toHaveBeenCalledTimes(1))
    expect(mocks.draft).not.toHaveBeenCalled()
    expect(localStorage.getItem('studio:workshop-n8n:["easel","workspace"]')).not.toContain(
      'private task'
    )
  })
  it('retains a lost acknowledgement across remount and restores by reading without sending again', async () => {
    mocks.start.mockImplementation(async (_api, _agent, _prompt, save) => {
      save(pointer)
      throw new Error('delivery_unverifiable')
    })
    const mounted = view()
    fireEvent.click(screen.getByRole('button', { name: 'Run through n8n' }))
    await screen.findByRole('alert')
    mounted.unmount()
    view()
    await waitFor(() => expect(mocks.read).toHaveBeenCalledWith(api, pointer))
    expect(mocks.start).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Run through n8n' }).hasAttribute('disabled')).toBe(
      true
    )
    expect(readWorkshopN8nPointer('another', 'workspace')).toBeNull()
    expect(readWorkshopN8nPointer('easel', 'another')).toBeNull()
  })
  it('explains a failed run in plain words instead of a raw status code', async () => {
    saveWorkshopN8nPointer('easel', 'workspace', pointer)
    const task = {
      state: 'known' as const,
      id: 'queue-1',
      managedAgentId: 'agent-1',
      status: 'failed' as const,
      errorCode: 'codex_session_active_writer'
    }
    mocks.read.mockResolvedValue({
      controls: {
        execution: { id: 'execution-1', status: 'error' },
        nativeTask: task,
        nativeTasks: [
          { identityKey: 'production', nodeId: 'production', managedAgentId: 'agent-1', task }
        ],
        cancellationPending: false
      },
      outputs: null
    })
    view()
    await screen.findByText(/The Codex app is using this conversation/)
    expect(screen.queryByText(/error · execution-1/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Clear and start over' })).toBeTruthy()
  })
  it('does not clear or label an unverifiable native task as completed', async () => {
    saveWorkshopN8nPointer('easel', 'workspace', pointer)
    mocks.read.mockResolvedValue({
      controls: {
        execution: { id: 'execution-1', status: 'success' },
        nativeTask: { state: 'unverifiable' },
        cancellationPending: false
      },
      outputs: null
    })
    view()
    await screen.findByText('The native task cannot currently be verified.')
    expect(screen.queryByRole('button', { name: 'Clear completed execution reference' })).toBeNull()
  })
  it('persists an accepted retry identity before refreshing or reopening', async () => {
    saveWorkshopN8nPointer('easel', 'workspace', pointer)
    mocks.read.mockResolvedValue({
      controls: {
        execution: { id: 'execution-1', status: 'error' },
        nativeTask: { state: 'none' },
        cancellationPending: false
      },
      outputs: null
    })
    api.executions.retry.mockResolvedValue({ id: 'execution-2' })
    view()
    await screen.findByRole('button', { name: 'Retry' })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    })
    expect(readWorkshopN8nPointer('easel', 'workspace')?.executionId).toBe('execution-2')
    expect(mocks.read).toHaveBeenLastCalledWith(api, { ...pointer, executionId: 'execution-2' })
  })
})
