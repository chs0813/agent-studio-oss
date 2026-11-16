// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { N8nWorkflowImportDialog } from './N8nWorkflowImportDialog'
import type { N8nEngineApi } from '../../../../shared/workflow-n8n-engine-types'
import type {
  N8nStudioImportApi,
  N8nStudioImportPreview
} from '../../../../shared/workflow-n8n-studio-import'

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
vi.mock('@/components/settings/N8nNativeHostIntegrationCard', () => ({
  N8nNativeHostIntegrationCard: () => <div>Original bridge settings</div>
}))
afterEach(cleanup)
function fixture() {
  const preview: N8nStudioImportPreview = {
    connectionId: '00000000-0000-4000-8000-000000000001',
    engineConnectionId: 'n8n-tag:original',
    sourceHash: `sha256:${'a'.repeat(64)}`,
    sourcePlanHash: `sha256:${'b'.repeat(64)}`,
    workflowId: 'old-flow',
    version: 3,
    title: 'Existing source',
    agent: { id: 'stable', displayName: 'Original Agent', system: 'codex', available: true },
    bridge: {
      running: true,
      connectionId: 'bridge',
      bridgeUrl: 'http://127.0.0.1:3210',
      protectionGap: null,
      capabilities: { task: true, status: true, output: true, cancel: true, retry: true }
    },
    ready: true
  }
  const api = {
    getStatus: vi.fn(async () => ({
      settings: { connectionId: preview.connectionId, baseUrl: 'https://n8n.example' },
      hasCredential: true,
      protectionGap: null
    })),
    createWorkflow: vi
      .fn<N8nEngineApi['createWorkflow']>()
      .mockResolvedValue({ id: 'generic', name: 'Generic', active: false }),
    studioImports: {
      preview: vi.fn<N8nStudioImportApi['preview']>().mockImplementation(async () => preview),
      create: vi
        .fn<N8nStudioImportApi['create']>()
        .mockResolvedValue({ id: 'new', name: 'Existing source', active: false })
    }
  }
  const onImported = vi.fn()
  const onOpenChange = vi.fn()
  const view = render(
    <N8nWorkflowImportDialog api={api} open onImported={onImported} onOpenChange={onOpenChange} />
  )
  const select = (text: string) => {
    fireEvent.change(screen.getByLabelText('n8n or Studio workflow JSON'), {
      target: { files: [{ size: text.length, text: async () => text }] }
    })
  }
  return { api, preview, select, view, onImported, onOpenChange }
}
const sourceText = JSON.stringify({ schemaVersion: 2, workflowId: 'old-flow' })
describe('original owner selection for workflow imports', () => {
  it('reports unsupported source semantics without falling back to a generic n8n write', async () => {
    const f = fixture()
    f.api.studioImports.preview.mockRejectedValueOnce(
      new Error('n8n_studio_conversion_task_config_unsupported:task')
    )
    f.select(sourceText)
    expect((await screen.findByRole('alert')).textContent).toContain('Studio import supports')
    expect(f.api.createWorkflow).not.toHaveBeenCalled()
    expect(f.api.studioImports.create).not.toHaveBeenCalled()
  })
  it('blocks Studio import on an older host without source-import capabilities', async () => {
    const f = fixture()
    f.view.rerender(
      <N8nWorkflowImportDialog
        api={{ getStatus: f.api.getStatus, createWorkflow: f.api.createWorkflow }}
        open
        onImported={f.onImported}
        onOpenChange={f.onOpenChange}
      />
    )
    f.select(sourceText)
    await screen.findByRole('alert')
    expect(f.api.createWorkflow).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Import as a new workflow' })).toHaveProperty(
      'disabled',
      true
    )
  })
  it('rejects oversized source files before reading them', async () => {
    fixture()
    const text = vi.fn(async () => sourceText)
    fireEvent.change(screen.getByLabelText('n8n or Studio workflow JSON'), {
      target: { files: [{ size: 2_000_001, text }] }
    })
    await screen.findByRole('alert')
    expect(text).not.toHaveBeenCalled()
  })
  it('invalidates a source preview when the captured service no longer accepts dependency refresh', async () => {
    const f = fixture()
    f.select(sourceText)
    await screen.findByText('Original Agent · codex')
    f.api.studioImports.preview.mockRejectedValueOnce(
      new Error('n8n_studio_import_connection_changed')
    )
    fireEvent.click(screen.getByRole('button', { name: 'Refresh import dependencies' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('button', { name: 'Import as a new workflow' })).toHaveProperty(
      'disabled',
      true
    )
    expect(f.api.getStatus).toHaveBeenCalledTimes(1)
  })
  it('reports an unconfirmed creation and does not report it as a completed import', async () => {
    const f = fixture()
    f.api.studioImports.create.mockRejectedValueOnce(new Error('n8n_engine_http_500'))
    f.select(sourceText)
    await screen.findByText('Original Agent · codex')
    fireEvent.click(screen.getByRole('button', { name: 'Import as a new workflow' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Unable to confirm the import')
    expect(f.onImported).not.toHaveBeenCalled()
    expect(f.onOpenChange).not.toHaveBeenCalled()
  })
  it('previews a Studio file and confirms the captured source and engine through main IPC', async () => {
    const f = fixture()
    f.select(sourceText)
    await screen.findByText('Original Agent · codex')
    expect(f.api.studioImports.preview).toHaveBeenCalledWith({
      connectionId: f.preview.connectionId,
      text: sourceText
    })
    expect(f.api.studioImports.create).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Import as a new workflow' }))
    await waitFor(() => expect(f.onImported).toHaveBeenCalled())
    expect(f.api.studioImports.create).toHaveBeenCalledWith({
      connectionId: f.preview.connectionId,
      engineConnectionId: f.preview.engineConnectionId,
      sourceHash: f.preview.sourceHash,
      text: sourceText
    })
    expect(f.api.createWorkflow).not.toHaveBeenCalled()
  })
  it('shows every stage Agent in a sequential source preview', async () => {
    const f = fixture()
    f.preview.agents = [
      f.preview.agent,
      { id: 'reviewer', displayName: 'Original Reviewer', system: 'hermes', available: true }
    ]
    f.select(sourceText)
    await screen.findByText('Original Agent · codex → Original Reviewer · hermes')
    expect(f.api.studioImports.create).not.toHaveBeenCalled()
  })
  it('blocks missing dependencies and refreshes the captured scope without following a new service', async () => {
    const f = fixture()
    f.preview.ready = false
    f.select(sourceText)
    await screen.findByText('Original Agent · codex')
    expect(screen.getByRole('button', { name: 'Import as a new workflow' })).toHaveProperty(
      'disabled',
      true
    )
    f.preview.ready = true
    fireEvent.click(screen.getByRole('button', { name: 'Refresh import dependencies' }))
    await waitFor(() => expect(f.api.studioImports.preview).toHaveBeenCalledTimes(2))
    expect(f.api.getStatus).toHaveBeenCalledTimes(1)
    expect(f.api.studioImports.preview.mock.calls[1]).toEqual([
      { connectionId: f.preview.connectionId, text: sourceText }
    ])
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Import as a new workflow' })).toHaveProperty(
        'disabled',
        false
      )
    )
  })
  it('retains generic n8n import sanitization and does not invoke the Studio converter', async () => {
    const f = fixture()
    f.select(
      JSON.stringify({
        name: 'Generic',
        active: true,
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
      })
    )
    await screen.findByText('Generic')
    fireEvent.click(screen.getByRole('button', { name: 'Import as a new workflow' }))
    await waitFor(() => expect(f.api.createWorkflow).toHaveBeenCalled())
    expect(f.api.createWorkflow.mock.calls[0]?.[0]).not.toHaveProperty('active')
    expect(f.api.studioImports.preview).not.toHaveBeenCalled()
  })
  it('ignores a source preview that completes after closing the dialog', async () => {
    const f = fixture()
    let finish: ((value: N8nStudioImportPreview) => void) | undefined
    f.api.studioImports.preview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    f.select(sourceText)
    await waitFor(() => expect(finish).toBeDefined())
    f.view.rerender(
      <N8nWorkflowImportDialog
        api={f.api}
        open={false}
        onImported={f.onImported}
        onOpenChange={f.onOpenChange}
      />
    )
    finish?.(f.preview)
    f.view.rerender(
      <N8nWorkflowImportDialog
        api={f.api}
        open
        onImported={f.onImported}
        onOpenChange={f.onOpenChange}
      />
    )
    await waitFor(() => expect(screen.queryByText('Original Agent · codex')).toBeNull())
    expect(f.api.studioImports.create).not.toHaveBeenCalled()
  })
})
