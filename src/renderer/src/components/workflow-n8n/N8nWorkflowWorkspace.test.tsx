// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { N8nEngineApi } from '../../../../shared/workflow-n8n-engine-types'
import { N8nWorkflowWorkspace } from './N8nWorkflowWorkspace'

afterEach(cleanup)
function fixture() {
  const workflow = { id: 'flow-1', name: 'Original workflow', active: false }
  const listWorkflows = vi
    .fn<N8nEngineApi['listWorkflows']>()
    .mockResolvedValue({ data: [workflow], nextCursor: null })
  const listExecutions = vi.fn<N8nEngineApi['listExecutions']>().mockResolvedValue({
    data: [
      {
        id: 'execution-2',
        workflowId: workflow.id,
        status: 'success',
        mode: 'manual',
        startedAt: null,
        stoppedAt: null,
        retryOf: 'execution-1'
      }
    ],
    nextCursor: null
  })
  const createWorkflow = vi.fn<N8nEngineApi['createWorkflow']>().mockResolvedValue(workflow)
  const executions = {
    getControls: vi.fn(),
    getOutputs: vi.fn(),
    decide: vi.fn(),
    cancel: vi.fn(),
    retry: vi.fn()
  }
  const api: N8nEngineApi = {
    executions,
    getStatus: async () => ({
      settings: {
        connectionId: '2c095bf2-7cd0-4e96-a2a2-fd72b2448c42',
        baseUrl: 'https://n8n.example/base'
      },
      hasCredential: true,
      protectionGap: null
    }),
    connect: async () => {
      throw new Error('unused')
    },
    disconnect: async () => {
      throw new Error('unused')
    },
    getWorkflow: async () => {
      throw new Error('unused')
    },
    listWorkflows,
    listExecutions,
    createWorkflow,
    getExecution: async () => {
      throw new Error('unused')
    },
    getExecutionControls: async () => {
      throw new Error('unused')
    },
    decideExecution: async () => {
      throw new Error('unused')
    },
    cancelExecution: async () => {
      throw new Error('unused')
    },
    stopExecution: async () => {
      throw new Error('unused')
    },
    retryExecution: async () => {
      throw new Error('unused')
    }
  }
  return {
    api,
    executions,
    workflow,
    getWorkflow: async () => {
      throw new Error('unused')
    },
    listWorkflows,
    listExecutions,
    createWorkflow,
    openEditor: vi.fn(async () => true)
  }
}
describe('n8n workflow workspace', () => {
  it('reads running executions explicitly and retains an open control dialog when a refreshed list temporarily omits its row', async () => {
    const f = fixture()
    const run = {
      id: 'running-1',
      workflowId: 'flow-1',
      status: 'running',
      mode: 'manual',
      startedAt: null,
      stoppedAt: null
    }
    let omitted = false
    f.listExecutions.mockImplementation(async (input) => ({
      data: input?.status === 'running' && !omitted ? [run] : [],
      nextCursor: null
    }))
    const controls = {
      execution: run,
      businessApproval: true,
      businessApprovalRef: `sha256:${'a'.repeat(64)}`,
      nativeTask: { state: 'none' as const },
      cancellationPending: false
    }
    f.executions.getControls.mockResolvedValue(controls)
    f.executions.decide.mockImplementation(async () => {
      omitted = true
      return { ...controls, businessApproval: false }
    })
    render(<N8nWorkflowWorkspace api={f.api} openEditor={f.openEditor} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Execution controls' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Approve business result' }))
    await waitFor(() => expect(screen.queryByText('#running-1 · manual')).toBeNull())
    expect(screen.getByRole('dialog')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh execution state' }))
    await screen.findByText('Workflow status: running')
    expect(f.listExecutions).toHaveBeenCalledWith({ status: 'running', limit: 100 })
    expect(f.executions.getControls).toHaveBeenCalledWith({
      connectionId: '2c095bf2-7cd0-4e96-a2a2-fd72b2448c42',
      executionId: 'running-1'
    })
  })
  it('keeps an opened execution on its captured service when a feed refresh switches services', async () => {
    const f = fixture()
    const run = {
      id: 'same-id',
      workflowId: 'flow-1',
      status: 'running',
      mode: 'manual',
      startedAt: null,
      stoppedAt: null
    }
    f.listExecutions.mockResolvedValue({ data: [run], nextCursor: null })
    f.executions.getControls.mockResolvedValue({
      execution: run,
      nativeTask: { state: 'none' },
      businessApproval: true,
      businessApprovalRef: `sha256:${'a'.repeat(64)}`,
      cancellationPending: false
    })
    render(<N8nWorkflowWorkspace api={f.api} openEditor={f.openEditor} />)
    fireEvent.click((await screen.findAllByRole('button', { name: 'Execution controls' }))[0])
    await screen.findByRole('button', { name: 'Approve business result' })
    f.api.getStatus = async () => ({
      settings: { connectionId: 'other-engine', baseUrl: 'https://other.example' },
      hasCredential: true,
      protectionGap: null
    })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh workflows', hidden: true }))
    await waitFor(() => expect(f.listExecutions).toHaveBeenCalledTimes(4))
    f.executions.getControls.mockRejectedValue(new Error('n8n_execution_connection_changed'))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh execution state' }))
    await screen.findByRole('alert')
    expect(f.executions.getControls).toHaveBeenLastCalledWith({
      connectionId: '2c095bf2-7cd0-4e96-a2a2-fd72b2448c42',
      executionId: 'same-id'
    })
    expect(screen.queryByRole('button', { name: 'Approve business result' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Review original execution result' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(f.openEditor).not.toHaveBeenCalled()
  })
  it('does not fall back to unsafe positional controls on hosts without scoped execution capability', async () => {
    const f = fixture()
    delete f.api.executions
    f.api.getExecutionControls = vi.fn()
    render(<N8nWorkflowWorkspace api={f.api} openEditor={f.openEditor} />)
    const button = await screen.findByRole('button', { name: 'Execution controls' })
    expect(button).toHaveProperty('disabled', true)
    fireEvent.click(button)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(f.api.getExecutionControls).not.toHaveBeenCalled()
  })
  it('does not route a previous service definition through a changed connection after a failed read', async () => {
    const f = fixture()
    render(<N8nWorkflowWorkspace api={f.api} openEditor={f.openEditor} />)
    await screen.findByText('Original workflow')
    f.api.getStatus = async () => ({
      settings: {
        connectionId: '4284d1c1-a61a-4af6-8a5f-7c7b108acdf2',
        baseUrl: 'https://new-service.example'
      },
      hasCredential: true,
      protectionGap: null
    })
    f.listWorkflows.mockRejectedValueOnce(new Error('new service unavailable'))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh workflows' }))
    await screen.findByRole('alert')
    expect(screen.queryByText('Original workflow')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open editor' })).toBeNull()
  })
  it('reads original state, searches the public API and opens original editor routes through the browser owner', async () => {
    const f = fixture()
    render(<N8nWorkflowWorkspace api={f.api} openEditor={f.openEditor} />)
    await screen.findByText('Original workflow')
    fireEvent.change(screen.getByLabelText('Search workflows'), { target: { value: 'Named' } })
    fireEvent.click(screen.getByRole('button', { name: 'Search workflows' }))
    await waitFor(() => expect(f.listWorkflows).toHaveBeenCalledWith({ name: 'Named', limit: 100 }))
    fireEvent.click(screen.getByRole('button', { name: 'New workflow' }))
    await waitFor(() =>
      expect(f.openEditor).toHaveBeenCalledWith('https://n8n.example/base/workflow/new')
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open execution details' }))
    await waitFor(() =>
      expect(f.openEditor).toHaveBeenCalledWith(
        'https://n8n.example/base/workflow/flow-1/executions/execution-2'
      )
    )
    expect(f.createWorkflow).not.toHaveBeenCalled()
    expect(screen.getByText('Retry of execution #execution-1')).toBeTruthy()
  })
  it('requires a parsed preview before creating an inactive imported definition and never starts a native task', async () => {
    const f = fixture()
    render(<N8nWorkflowWorkspace api={f.api} openEditor={f.openEditor} />)
    await screen.findByText('Original workflow')
    fireEvent.click(screen.getByRole('button', { name: 'Import workflow' }))
    expect(screen.getByRole('button', { name: 'Import as a new workflow' })).toHaveProperty(
      'disabled',
      true
    )
    const source = {
      name: 'Imported template',
      active: true,
      id: 'old-id',
      pinData: { previous: true },
      nodes: [
        {
          name: 'Start',
          type: 'n8n-nodes-base.manualTrigger',
          typeVersion: 1,
          position: [0, 0],
          parameters: {}
        }
      ],
      connections: {},
      settings: {}
    }
    const file = new File([JSON.stringify(source)], 'template.json', { type: 'application/json' })
    fireEvent.change(screen.getByLabelText('n8n or Studio workflow JSON'), {
      target: { files: [file] }
    })
    await screen.findByText('Imported template')
    expect(f.createWorkflow).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Import as a new workflow' }))
    await waitFor(() => expect(f.createWorkflow).toHaveBeenCalledTimes(1))
    const saved = f.createWorkflow.mock.calls[0][0]
    expect(saved).not.toHaveProperty('pinData')
    expect(saved).not.toHaveProperty('active')
    expect(saved).not.toHaveProperty('id')
    expect(f.openEditor).not.toHaveBeenCalled()
  })
  it('does not replace retained engine state with invented success when refresh fails', async () => {
    const f = fixture()
    render(<N8nWorkflowWorkspace api={f.api} openEditor={f.openEditor} />)
    await screen.findByText('Original workflow')
    f.listExecutions.mockRejectedValueOnce(new Error('private auth headers'))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh workflows' }))
    await screen.findByRole('alert')
    expect(screen.getByText('success')).toBeTruthy()
    expect(document.body.textContent).not.toContain('private auth headers')
  })
})
