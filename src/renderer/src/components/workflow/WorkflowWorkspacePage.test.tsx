// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import WorkflowWorkspacePage from './WorkflowWorkspacePage'

vi.mock('../workflow-n8n/N8nWorkflowWorkspace', () => ({
  N8nWorkflowWorkspace: ({ onCreateMethod }: { onCreateMethod?: () => void }) => (
    <button data-testid="original-n8n-owner" onClick={onCreateMethod}>
      New Studio method
    </button>
  )
}))
vi.mock('./WorkflowLegacyHistoryPanel', () => ({
  WorkflowLegacyHistoryPanel: () => <div data-testid="retained-original-history" />
}))
vi.mock('./StudioWorkflowWorkspace', () => ({
  StudioWorkflowWorkspace: () => <div data-testid="original-studio-workflow-owner" />
}))

beforeEach(() => {
  useAppStore.getState().clearPendingWorkflowRunId()
  useAppStore.getState().setSelectedLeftSubmenuId(null)
})
afterEach(cleanup)

describe('workflow owner route', () => {
  it('opens on Studio methods while keeping the connector and original history reachable', () => {
    render(<WorkflowWorkspacePage />)
    expect(screen.getByTestId('original-studio-workflow-owner')).toBeTruthy()
    expect(screen.queryByTestId('retained-original-history')).toBeNull()
  })

  it('keeps n8n as the selected external connector', () => {
    useAppStore.getState().setSelectedLeftSubmenuId('n8n')
    render(<WorkflowWorkspacePage />)
    expect(screen.getByTestId('original-n8n-owner')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'New Studio method' }))
    expect(screen.getByTestId('original-studio-workflow-owner')).toBeTruthy()
    expect(screen.queryByTestId('original-n8n-owner')).toBeNull()
  })

  it('renders the retained owner when the collection column selects it', () => {
    useAppStore.getState().setSelectedLeftSubmenuId('easel')
    render(<WorkflowWorkspacePage />)
    expect(screen.getByTestId('retained-original-history')).toBeTruthy()
    expect(screen.queryByTestId('original-n8n-owner')).toBeNull()
  })

  it('routes a Room run link to the retained owner without clearing the original run identity', () => {
    useAppStore.getState().openWorkflowPage('retained-run')
    render(<WorkflowWorkspacePage />)
    expect(screen.getByTestId('retained-original-history')).toBeTruthy()
    expect(useAppStore.getState().pendingWorkflowRunId).toBe('retained-run')
  })

  // Why the linked run wins even over an explicit n8n selection: the run can only be displayed by
  // the retained panel, so rendering n8n would drop the run the caller asked to see. This is the
  // same precedence the collection column applies, asserted here on the rendering side.
  it('prefers the linked run over an n8n selection', () => {
    useAppStore.getState().setSelectedLeftSubmenuId('n8n')
    useAppStore.getState().openWorkflowPage('retained-run')
    render(<WorkflowWorkspacePage />)
    expect(screen.getByTestId('retained-original-history')).toBeTruthy()
  })

  // Why the workspace column is identified rather than the page being anonymous: the primary
  // navigation e2e spec asserts this testid is visible after clicking Workflow, so it is the hook
  // that proves the area mounted at all.
  it('keeps a stable hook for the mounted area', () => {
    render(<WorkflowWorkspacePage />)
    expect(screen.getByTestId('workflow-workspace-page')).toBeTruthy()
  })

  // Why the routing decision is published: each engine draws its own marker only in its ready state
  // — an unconfigured n8n renders an integration card — so the visual acceptance run cannot tell
  // "this column chose n8n" from "n8n is connected" without it. These assertions pin the attribute
  // the harness reads, at the level where it can be checked without launching the app.
  it('publishes which engine it routed to', () => {
    const { unmount } = render(<WorkflowWorkspacePage />)
    expect(screen.getByTestId('workflow-workspace-page').getAttribute('data-workflow-engine')).toBe(
      'studio'
    )
    unmount()

    useAppStore.getState().setSelectedLeftSubmenuId('easel')
    render(<WorkflowWorkspacePage />)
    expect(screen.getByTestId('workflow-workspace-page').getAttribute('data-workflow-engine')).toBe(
      'easel'
    )
  })
})
