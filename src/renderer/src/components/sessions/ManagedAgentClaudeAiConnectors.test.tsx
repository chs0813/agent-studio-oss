// @vitest-environment happy-dom
vi.mock('./ClaudeAiConnectorStatus', () => ({ ClaudeAiConnectorStatus: () => null }))
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ManagedAgentClaudeAiConnectors } from './ManagedAgentClaudeAiConnectors'
import { ClaudeAiConnectorsDefaultSetting } from '../settings/ClaudeAiConnectorsDefaultSetting'
import { getDefaultPersistedState } from '../../../../shared/constants'
const mocks = vi.hoisted(() => ({ save: vi.fn(), defaultEnabled: true }))
vi.mock('@/store', () => ({
  useAppStore: (selector: (state: unknown) => unknown) =>
    selector({ settings: { claudeAiConnectorsDefaultEnabled: mocks.defaultEnabled } })
}))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
vi.mock('./managed-agent-directory-context', () => ({
  useManagedAgentDirectory: () => ({
    governance: {
      snapshot: { profiles: [{ agentId: 'a', revision: 4, assignments: [], modelTier: 'strong' }] },
      saveProfile: mocks.save
    }
  })
}))
beforeEach(() => {
  mocks.save.mockResolvedValue({})
  mocks.defaultEnabled = true
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})
it('shows inherited loading and persists a per-Agent disable without altering model settings', async () => {
  render(<ManagedAgentClaudeAiConnectors agentId="a" />)
  const select = screen.getByRole('combobox', { name: 'claude.ai connectors' })
  expect(select).toHaveProperty('value', 'default')
  expect(screen.getByRole('option', { name: 'Follow default (Load)' })).toBeTruthy()
  fireEvent.change(select, { target: { value: 'false' } })
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith({
      agentId: 'a',
      expectedRevision: 4,
      assignments: [],
      claudeAiConnectorsEnabled: false
    })
  )
})
it('shows a configurable disabled default and can clear the override', async () => {
  mocks.defaultEnabled = false
  render(<ManagedAgentClaudeAiConnectors agentId="a" />)
  expect(screen.getByRole('option', { name: 'Follow default (Do not load)' })).toBeTruthy()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'default' } })
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({ claudeAiConnectorsEnabled: null })
    )
  )
})
it('changes the existing global setting instead of a separate configuration store', () => {
  const updateSettings = vi.fn()
  render(
    <ClaudeAiConnectorsDefaultSetting
      settings={getDefaultPersistedState('/isolated-fixture').settings}
      updateSettings={updateSettings}
    />
  )
  fireEvent.click(screen.getByRole('switch'))
  expect(updateSettings).toHaveBeenCalledWith({ claudeAiConnectorsDefaultEnabled: true })
})
it('can configure an older Agent without a profile yet', async () => {
  render(<ManagedAgentClaudeAiConnectors agentId="older-agent" />)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'false' } })
  await waitFor(() =>
    expect(mocks.save).toHaveBeenCalledWith({
      agentId: 'older-agent',
      expectedRevision: 0,
      assignments: [{ projectId: null, roleIds: [], responsibilities: '' }],
      claudeAiConnectorsEnabled: false
    })
  )
})
