// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import type { WorkflowDefinitionV2Record } from '../../../../shared/agent-studio/workflow-v2-types'
import { WorkflowRetainedDefinition } from './WorkflowRetainedDefinition'

beforeEach(async () => {
  await i18n.changeLanguage('en')
})
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'api')
})
describe('retained original definition reads', () => {
  it('keeps unpublished drafts readable and reads the selected original published version without writing', async () => {
    const definition: WorkflowDefinitionV2Record['definition'] = {
      schemaVersion: 2,
      workflowId: 'old-workflow',
      version: 2,
      lifecycle: 'draft',
      title: 'Retained draft',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
      nodes: [{ id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} }],
      edges: [],
      createdAt: '2026-10-05T00:00:00Z',
      updatedAt: '2026-10-05T00:00:00Z'
    }
    const getV2 = vi.fn(async (request: { workflowId: string; version?: number }) => ({
      definition: { ...definition, version: request.version ?? 2 }
    }))
    Object.defineProperty(window, 'api', { configurable: true, value: { workflow: { getV2 } } })
    render(<WorkflowRetainedDefinition workflowId="old-workflow" publishedVersions={[1]} />)
    await screen.findByText('Retained draft · v2')
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: '1' }))
    await waitFor(() =>
      expect(getV2).toHaveBeenCalledWith({ workflowId: 'old-workflow', version: 1 })
    )
    await screen.findByText('Retained draft · v1')
  })
})
