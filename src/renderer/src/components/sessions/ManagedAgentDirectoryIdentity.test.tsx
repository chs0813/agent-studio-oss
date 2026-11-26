// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ManagedAgentDirectoryIdentity } from './ManagedAgentDirectoryIdentity'
import { openManagedAgent } from './managed-agent-open'
vi.mock('./managed-agent-open', () => ({ openManagedAgent: vi.fn(async () => {}) }))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
describe('directory native configuration entry', () => {
  it('still reports a native settings open failure outside the shared name editor', async () => {
    vi.mocked(openManagedAgent).mockRejectedValueOnce(new Error('native_settings_unavailable'))
    render(
      <ManagedAgentDirectoryIdentity
        instance={{
          id: 'existing',
          system: 'claude',
          displayName: 'Lin',
          workspaceId: 'existing-workspace',
          workspacePath: '/fixture/project',
          createdAt: '',
          lastOpenedAt: null,
          tabId: null
        }}
        snapshot={null}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }))
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveProperty('textContent', 'native_settings_unavailable')
    )
  })
  it('opens the existing Agent workspace and session rather than copying model/permission settings', async () => {
    const instance = {
      id: 'existing',
      system: 'claude',
      displayName: 'Lin',
      workspaceId: 'existing-workspace',
      workspacePath: '/fixture/project',
      createdAt: '',
      lastOpenedAt: null,
      tabId: null,
      providerSession: { key: 'session_id', id: 'original-thread' }
    } as const
    render(<ManagedAgentDirectoryIdentity instance={instance} snapshot={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }))
    await waitFor(() => expect(openManagedAgent).toHaveBeenCalledExactlyOnceWith(instance))
  })
})
