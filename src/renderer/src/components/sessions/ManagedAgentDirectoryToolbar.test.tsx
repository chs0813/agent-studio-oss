// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { ManagedAgentDirectoryToolbar } from './ManagedAgentDirectoryToolbar'
import { ManagedAgentDirectoryProvider } from './managed-agent-directory-context'
import { useManagedAgentDirectoryGovernance } from './use-managed-agent-directory-governance'
import { useManagedAgentDirectoryRegistry } from './use-managed-agent-directory-registry'

vi.mock('./use-managed-agent-directory-registry', () => ({
  useManagedAgentDirectoryRegistry: vi.fn()
}))
vi.mock('./use-managed-agent-directory-governance', () => ({
  useManagedAgentDirectoryGovernance: vi.fn()
}))

const entries: ManagedAgentInstance[] = ['codex', 'grok'].map((id) => ({
  id,
  system: id === 'codex' ? 'codex' : 'grok',
  displayName: id === 'codex' ? '林舟' : '知夏',
  workspaceId: `folder-${id}`,
  workspacePath: `/fixture/${id}`,
  createdAt: '2026-10-03T00:00:00Z',
  lastOpenedAt: null,
  tabId: null,
  providerSession: { key: 'session_id', id: `native-${id}` }
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(useManagedAgentDirectoryRegistry).mockReturnValue({
    managedInstances: entries,
    setManagedInstances: vi.fn(),
    reloadRegistry: vi.fn(),
    registryError: null,
    registryLoading: false
  })
  vi.mocked(useManagedAgentDirectoryGovernance).mockReturnValue({
    snapshot: { ...emptyDirectoryGovernance(), projects: [] },
    error: '',
    loading: false,
    reload: vi.fn(),
    saveProfile: vi.fn(),
    saveRole: vi.fn(),
    saveRoleTemplate: vi.fn(),
    saveOrganization: vi.fn(),
    saveStructure: vi.fn()
  })
})
afterEach(() => cleanup())

function renderCollection(): void {
  render(
    <ManagedAgentDirectoryProvider enabled>
      <ManagedAgentDirectoryToolbar />
    </ManagedAgentDirectoryProvider>
  )
}

/** The pane, found by hook rather than by accessible name: the name is localized. */
function findPane(): HTMLElement {
  const pane = document.querySelector<HTMLElement>('[data-agent-directory]')
  if (!pane) {
    throw new Error('the directory collection did not render')
  }
  return pane
}

describe('ManagedAgentDirectoryToolbar', () => {
  it('keeps creation in the workspace without a second organization menu or collection width', () => {
    renderCollection()
    const pane = findPane()
    expect(pane.style.width).toBe('')
    expect(pane).not.toHaveClass('border-r')
    expect(pane.querySelector('header')).not.toBeNull()
    expect(pane.querySelector('nav')).toBeNull()
    expect(pane.querySelector('[data-organization-view]')).toBeNull()
  })

  it('renders nothing outside the existing directory provider', () => {
    const { container } = render(<ManagedAgentDirectoryToolbar />)
    expect(container).toBeEmptyDOMElement()
  })
})
