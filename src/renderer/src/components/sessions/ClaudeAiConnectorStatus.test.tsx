// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ClaudeAiConnectorStatus } from './ClaudeAiConnectorStatus'
import { RoomStudioApprovalReview } from '../rooms/RoomStudioApprovalReview'
import type { ClaudeAiConnectorGrant } from '../../../../shared/claude-ai-connector-authorization'
const mocks = vi.hoisted(() => ({
  read: vi.fn<() => Promise<ClaudeAiConnectorGrant | null>>(),
  directory: vi.fn(),
  agents: vi.fn(),
  decide: vi.fn(),
  defaultEnabled: false
}))
vi.mock('@/store', () => ({
  useAppStore: (select: (s: unknown) => unknown) =>
    select({ settings: { claudeAiConnectorsDefaultEnabled: mocks.defaultEnabled } })
}))
vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string, values?: Record<string, string>) =>
    fallback.replace(/{{(\w+)}}/g, (_match, key) => values?.[key] ?? `{{${key}}}`)
}))
vi.mock('sonner', () => ({ toast: { info: vi.fn() } }))
const original = window.api
const grant: ClaudeAiConnectorGrant = {
  agentId: 'a',
  grantedBy: 'manager',
  reason: 'approved need',
  grantedAt: '2026-11-08T00:00:00Z',
  expiresAt: '2026-11-08T02:00:00Z'
}
beforeEach(() => {
  mocks.read.mockResolvedValue(null)
  mocks.directory.mockResolvedValue({ profiles: [{ agentId: 'a' }] })
  mocks.agents.mockResolvedValue([{ id: 'manager', displayName: 'Manager' }])
  mocks.decide.mockResolvedValue('applied')
  mocks.defaultEnabled = false
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      roomV2: {
        getClaudeAiConnectorGrant: mocks.read,
        decideApproval: mocks.decide
      },
      managedAgents: { getDirectory: mocks.directory, list: mocks.agents }
    }
  })
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  Object.defineProperty(window, 'api', { configurable: true, value: original })
})
it('shows closed for an Agent following the disabled default', async () => {
  render(<ClaudeAiConnectorStatus agentId="a" />)
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Closed'))
})
it('shows the expiry and actual approver of a temporary grant', async () => {
  mocks.read.mockResolvedValue(grant)
  render(<ClaudeAiConnectorStatus agentId="a" />)
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toContain('approved by Manager')
  )
  expect(screen.getByRole('status').textContent).toContain('2026')
})
it('distinguishes a user always-on preference from a missing grant', async () => {
  mocks.directory.mockResolvedValue({
    profiles: [{ agentId: 'a', claudeAiConnectorsEnabled: true }]
  })
  render(<ClaudeAiConnectorStatus agentId="a" />)
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe('Always enabled by the user')
  )
})
it('does not claim closed when the original owner cannot be read', async () => {
  mocks.read.mockRejectedValue(new Error('unavailable'))
  render(<ClaudeAiConnectorStatus agentId="a" />)
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toBe('Connector status unavailable')
  )
})
it('shows the same grant state on an approval card and refreshes it after approval', async () => {
  mocks.read.mockResolvedValueOnce(null).mockResolvedValue(grant)
  render(<RoomStudioApprovalReview roomId="r" attentionId="attention" connectorAgentId="a" />)
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Closed'))
  fireEvent.click(screen.getByRole('button', { name: '批准' }))
  await waitFor(() =>
    expect(screen.getByRole('status').textContent).toContain('approved by Manager')
  )
})
