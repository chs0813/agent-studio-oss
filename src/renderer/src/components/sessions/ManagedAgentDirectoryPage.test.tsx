// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { ManagedAgentDirectoryPage } from './ManagedAgentDirectoryPage'
import { ManagedAgentDirectoryProvider } from './managed-agent-directory-context'
import { updateManagedAgentInstance } from './managed-agent-registry'
import { useManagedAgentDirectoryRegistry } from './use-managed-agent-directory-registry'

vi.mock('./managed-agent-registry', () => ({ updateManagedAgentInstance: vi.fn() }))
vi.mock('./use-managed-agent-directory-registry', () => ({
  useManagedAgentDirectoryRegistry: vi.fn()
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))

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
  vi.mocked(useManagedAgentDirectoryRegistry).mockReturnValue({
    managedInstances: entries,
    setManagedInstances: vi.fn(),
    reloadRegistry: vi.fn(),
    registryError: null,
    registryLoading: false
  })
  vi.mocked(updateManagedAgentInstance).mockResolvedValue(entries)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/**
 * Both surfaces under the provider the shell mounts above them.
 *
 * Why a helper rather than a wrapper at each call site: the menu and the main area are separate
 * columns, and the state they share — the view, the search, the selection — comes from the shell's
 * provider rather than from the page.
 */
function renderDirectory(): ReturnType<typeof render> {
  return render(
    <ManagedAgentDirectoryProvider enabled>
      <ManagedAgentDirectoryPage />
    </ManagedAgentDirectoryProvider>
  )
}

describe('managed Agent directory', () => {
  it('lists and searches identities across systems without opening or sending a chat', () => {
    renderDirectory()
    expect(screen.getByRole('button', { name: '林舟 Codex' })).not.toBeNull()
    expect(screen.getByRole('button', { name: '知夏 Grok' })).not.toBeNull()
    fireEvent.change(screen.getByRole('textbox', { name: 'Search name or system' }), {
      target: { value: 'ＧＲＯＫ' }
    })
    expect(screen.queryByRole('button', { name: '林舟 Codex' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '知夏 Grok' }))
    expect(screen.getByText('/fixture/grok')).not.toBeNull()
    expect(updateManagedAgentInstance).not.toHaveBeenCalled()
  })

  it('shows the contacts and their filters in the main area, not in the menu column', () => {
    renderDirectory()
    const main = document.querySelector('[data-agent-directory-detail]')
    expect(main?.querySelector('[data-organization-project-filter]')).not.toBeNull()
    expect(main?.querySelector('[data-directory-agent="codex"]')).not.toBeNull()
    expect(document.querySelector('[data-agent-directory] [data-directory-agent]')).toBeNull()
  })

  it('writes only the name against the stable identity', async () => {
    renderDirectory()
    fireEvent.click(screen.getByRole('button', { name: '林舟 Codex' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Agent name' }), {
      target: { value: ' 主控林舟 ' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
    await waitFor(() =>
      expect(updateManagedAgentInstance).toHaveBeenCalledExactlyOnceWith('codex', {
        displayName: '主控林舟'
      })
    )
  })

  it('keeps rejected input with an inline error instead of claiming success', async () => {
    vi.mocked(updateManagedAgentInstance).mockRejectedValue(
      new Error('managed_agent_name_conflict')
    )
    renderDirectory()
    fireEvent.click(screen.getByRole('button', { name: '林舟 Codex' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Agent name' }), {
      target: { value: '知夏' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('同名'))
    expect(screen.getByRole('textbox', { name: 'Agent name' }).getAttribute('aria-invalid')).toBe(
      'true'
    )
    expect(screen.getByRole('button', { name: 'Save name' }).hasAttribute('disabled')).toBe(false)
  })

  it('does not report empty directory while loading', () => {
    vi.mocked(useManagedAgentDirectoryRegistry).mockReturnValue({
      managedInstances: [],
      setManagedInstances: vi.fn(),
      reloadRegistry: vi.fn(),
      registryError: null,
      registryLoading: true
    })
    renderDirectory()
    expect(screen.getByText('Loading agents')).not.toBeNull()
    expect(screen.queryByText('No matching Agents')).toBeNull()
  })
})
