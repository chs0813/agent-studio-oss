// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { StudioMcpPanel } from './StudioMcpPanel'
import { StudioMcpRegistration } from './StudioMcpRegistration'
import type { StudioMcpInventory } from '../../../../shared/studio-mcp'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
const original = window.api
const inventory: StudioMcpInventory = {
  sources: [{ id: 'a'.repeat(64), provider: 'codex', label: 'Native Codex user', revision: 'b'.repeat(64), status: 'available', canRegister: true }],
  servers: [{ ref: { sourceId: 'a'.repeat(64), name: 'fixture', revision: 'c'.repeat(64) }, provider: 'codex', transport: 'stdio', available: true }],
  distribution: 'additional-session-tools', inherited: 'native-user-and-project'
}
afterEach(() => { cleanup(); Object.defineProperty(window, 'api', { configurable: true, value: original }) })
it('saves only source references with the original profile revision', async () => {
  const save = vi.fn(async () => ({ profiles: [{ agentId: 'agent-a', revision: 5, mcpServerRefs: [inventory.servers[0].ref] }] }))
  Object.defineProperty(window, 'api', { configurable: true, value: {
    studioTools: { mcpInventory: async () => inventory, saveMcpDistribution: save },
    managedAgents: { getDirectory: async () => ({ profiles: [{ agentId: 'agent-a', revision: 4 }] }), list: async () => [{ id: 'agent-a', displayName: 'Review Agent' }] }
  } })
  render(<StudioMcpPanel />)
  await screen.findByText('Native configuration sources')
  fireEvent.change(screen.getByRole('combobox', { name: 'Agent' }), { target: { value: 'agent-a' } })
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'Save distribution' }))
  await waitFor(() => expect(save).toHaveBeenCalledWith({ agentId: 'agent-a', expectedRevision: 4, refs: [inventory.servers[0].ref] }))
  expect((await screen.findByRole('status')).textContent).toContain('References saved')
})
it('shows unavailable instead of fake servers when native owner rejects', async () => {
  Object.defineProperty(window, 'api', { configurable: true, value: {
    studioTools: { mcpInventory: async () => { throw new Error('not connected') } },
    managedAgents: { getDirectory: async () => ({}), list: async () => [] }
  } })
  render(<StudioMcpPanel />)
  expect((await screen.findByRole('alert')).textContent).toContain('unavailable')
  expect(screen.queryByRole('button', { name: 'Save distribution' })).toBeNull()
})
it('validates registration and preserves the source CAS without exposing rejection details', async () => {
  const register = vi.fn(async () => { throw new Error('private configuration') })
  Object.defineProperty(window, 'api', { configurable: true, value: { studioTools: { registerMcpServer: register } } })
  render(<StudioMcpRegistration inventory={inventory} onSaved={() => {}} />)
  fireEvent.change(screen.getByRole('combobox'), { target: { value: inventory.sources[0].id } })
  fireEvent.change(screen.getByLabelText('Server name'), { target: { value: 'new-tool' } })
  const input = screen.getByLabelText('Server configuration (JSON)')
  fireEvent.change(input, { target: { value: '{"transport":"stdio","command":"node","args":[]}' } })
  fireEvent.click(screen.getByRole('button', { name: 'Register a native MCP server' }))
  await waitFor(() => expect(register).toHaveBeenCalledWith({ sourceId: inventory.sources[0].id, expectedRevision: inventory.sources[0].revision, name: 'new-tool', server: { transport: 'stdio', command: 'node', args: [] } }))
  await screen.findByRole('alert')
  expect(screen.queryByText('private configuration')).toBeNull()
})
