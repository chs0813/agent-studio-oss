// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ManagedAgentLifecycle } from './ManagedAgentLifecycle'
import { updateManagedAgentInstance } from './managed-agent-registry'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
const agent: ManagedAgentInstance = {
  id: 'existing',
  system: 'claude',
  displayName: 'Existing',
  workspaceId: 'workspace',
  workspacePath: '/repo',
  createdAt: '',
  lastOpenedAt: null,
  tabId: null
}
vi.mock('./managed-agent-registry', () => ({ updateManagedAgentInstance: vi.fn() }))
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
})
describe('directory Agent lifecycle control', () => {
  it('updates the original identity and re-enables from the persisted result', async () => {
    vi.mocked(updateManagedAgentInstance).mockResolvedValue([{ ...agent, disabled: true }])
    const view = render(<ManagedAgentLifecycle instance={agent} />)
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() =>
      expect(updateManagedAgentInstance).toHaveBeenCalledExactlyOnceWith(agent.id, {
        disabled: true
      })
    )
    view.rerender(<ManagedAgentLifecycle instance={{ ...agent, disabled: true }} />)
    await waitFor(() => expect(screen.getByRole('button')).not.toHaveProperty('disabled', true))
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() =>
      expect(updateManagedAgentInstance).toHaveBeenLastCalledWith(agent.id, { disabled: false })
    )
  })
  it('shows persistence errors and leaves the Agent state unchanged', async () => {
    vi.mocked(updateManagedAgentInstance).mockRejectedValue(new Error('disk_failure'))
    render(<ManagedAgentLifecycle instance={agent} />)
    const status = screen.getByRole('status').textContent
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())
    expect(screen.getByRole('status').textContent).toBe(status)
    expect(screen.getByRole('button')).not.toHaveProperty('disabled', true)
  })
})
