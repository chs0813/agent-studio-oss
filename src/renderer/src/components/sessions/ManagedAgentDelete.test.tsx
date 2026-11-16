// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ManagedAgentDelete } from './ManagedAgentDelete'
import { deleteManagedAgentInstance } from './managed-agent-registry'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'

const agent: ManagedAgentInstance = {
  id: 'existing',
  system: 'claude',
  displayName: 'Existing',
  workspaceId: 'workspace',
  workspacePath: '/repo',
  createdAt: '',
  lastOpenedAt: null,
  tabId: null,
  disabled: true
}
vi.mock('./managed-agent-registry', () => ({ deleteManagedAgentInstance: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})

describe('Agent delete control', () => {
  it('offers nothing for an Agent that is still enabled', () => {
    render(<ManagedAgentDelete instance={{ ...agent, disabled: false }} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('needs a second click, and the second click deletes', async () => {
    vi.mocked(deleteManagedAgentInstance).mockResolvedValue([])
    render(<ManagedAgentDelete instance={agent} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete Agent' }))
    expect(deleteManagedAgentInstance).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' }))
    await waitFor(() =>
      expect(deleteManagedAgentInstance).toHaveBeenCalledExactlyOnceWith('existing')
    )
  })

  it('backs out without deleting, and shows why a refusal happened', async () => {
    render(<ManagedAgentDelete instance={agent} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete Agent' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(deleteManagedAgentInstance).not.toHaveBeenCalled()
    vi.mocked(deleteManagedAgentInstance).mockRejectedValue(
      new Error('managed_agent_delete_working')
    )
    fireEvent.click(screen.getByRole('button', { name: 'Delete Agent' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' }))
    expect((await screen.findByRole('alert')).textContent).toContain('进行中')
  })
})
