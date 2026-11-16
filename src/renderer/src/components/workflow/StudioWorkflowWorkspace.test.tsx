// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import type {
  WorkflowDefinitionV2Record,
  WorkflowDefinitionV2Summary
} from '../../../../shared/agent-studio/workflow-v2-types'
import { StudioWorkflowWorkspace } from './StudioWorkflowWorkspace'

vi.mock('./WorkflowLegacyHistoryPanel', () => ({
  WorkflowLegacyHistoryPanel: () => <div data-testid="original-run-owner" />
}))
vi.mock('../sessions/use-managed-agent-directory-registry', () => ({
  useManagedAgentDirectoryRegistry: () => ({ managedInstances: [], registryError: null })
}))
vi.mock('../sessions/use-managed-agent-directory-governance', () => ({
  useManagedAgentDirectoryGovernance: () => ({ snapshot: null, error: '' })
}))
const source: WorkflowDefinitionV2Record = {
  definition: {
    schemaVersion: 2,
    workflowId: 'method',
    version: 4,
    lifecycle: 'draft',
    title: 'Daily report',
    inputSchema: {},
    outputSchema: {},
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'finish',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
}
const summary: WorkflowDefinitionV2Summary = {
  workflowId: 'method',
  title: 'Daily report',
  lifecycle: 'draft',
  draftVersion: 4,
  publishedVersions: [],
  updatedAt: '2026-11-01T00:00:00Z'
}
const api = {
  listV2: vi.fn(async () => [summary]),
  getV2: vi.fn(async () => source),
  saveDraftV2: vi.fn(async () => ({ ...source, definition: { ...source.definition, version: 5 } })),
  publishV2: vi.fn(async () => ({
    ...source,
    definition: { ...source.definition, lifecycle: 'published' as const }
  })),
  createFromTemplateV2: vi.fn(async () => ({
    ...source,
    definition: { ...source.definition, workflowId: 'copy', version: 1 }
  }))
}
beforeEach(async () => {
  vi.clearAllMocks()
  await i18n.changeLanguage('en')
  Object.defineProperty(window, 'api', { configurable: true, value: { workflow: api } })
})
afterEach(cleanup)

describe('Studio method library original authoring', () => {
  it('opens the original draft and saves using its revision without starting or publishing', async () => {
    render(<StudioWorkflowWorkspace />)
    expect(screen.getByTestId('original-run-owner')).toBeTruthy()
    await userEvent.click(screen.getByRole('tab', { name: 'Templates' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit draft' }))
    fireEvent.change(await screen.findByLabelText('Method name'), {
      target: { value: 'Updated report' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() => expect(api.saveDraftV2).toHaveBeenCalledOnce())
    expect(api.saveDraftV2).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'method',
        expectedVersion: 4,
        title: 'Updated report',
        nodes: source.definition.nodes,
        edges: source.definition.edges
      })
    )
    expect(api.publishV2).not.toHaveBeenCalled()
    expect(api.createFromTemplateV2).not.toHaveBeenCalled()
  })

  it('retains the edited draft on a stale revision or owner error', async () => {
    api.saveDraftV2.mockRejectedValueOnce(new Error('workflow_revision_conflict'))
    render(<StudioWorkflowWorkspace />)
    await userEvent.click(screen.getByRole('tab', { name: 'Templates' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit draft' }))
    fireEvent.change(await screen.findByLabelText('Method name'), {
      target: { value: 'Keep this edit' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    expect((await screen.findByRole('alert')).textContent).toContain('workflow_revision_conflict')
    const input = screen.getByLabelText('Method name')
    expect(input instanceof HTMLInputElement && input.value).toBe('Keep this edit')
    expect(api.publishV2).not.toHaveBeenCalled()
  })

  it('copies the exact published template into a draft instead of launching work', async () => {
    api.listV2.mockResolvedValueOnce([
      {
        ...summary,
        lifecycle: 'published',
        draftVersion: undefined,
        latestPublishedVersion: 3,
        publishedVersions: [2, 3]
      }
    ])
    render(<StudioWorkflowWorkspace />)
    await userEvent.click(screen.getByRole('tab', { name: 'Templates' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Copy template' }))
    await waitFor(() =>
      expect(api.createFromTemplateV2).toHaveBeenCalledExactlyOnceWith({
        workflowId: 'method',
        version: 3
      })
    )
    expect(await screen.findByLabelText('Method name')).toBeTruthy()
    expect(api.saveDraftV2).not.toHaveBeenCalled()
    expect(api.publishV2).not.toHaveBeenCalled()
  })
})
