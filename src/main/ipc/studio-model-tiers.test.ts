import { afterEach, expect, it, vi } from 'vitest'
import { ManagedAgentModelSettings } from '../native-session/claude-agent-session-settings'
import { attachSavedAgentModelSource } from '../native-session/saved-agent-model-source'
import { registerStudioModelTierHandlers } from './studio-model-tiers'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, input: unknown) => unknown>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, input: unknown) => unknown) =>
      handlers.set(name, handler)
  }
}))
vi.mock('./browser-renderer-trust', () => ({
  requireTrustedBrowserRenderer: () => {
    throw new Error('untrusted_renderer')
  }
}))

it('rejects an untrusted model-unification write before touching the runtime or store', () => {
  const ready = vi.fn()
  registerStudioModelTierHandlers({}, {}, ready)
  const write = handlers.get('studioModelTiers:clearPostOverrides')
  if (!write) {
    throw new Error('missing model-unification handler')
  }
  expect(() => write({}, { roleId: 'engineer', expectedRevision: 4 })).toThrow('untrusted_renderer')
  expect(ready).not.toHaveBeenCalled()
})

afterEach(() => attachSavedAgentModelSource(null))

it('reads a saved Claude or Codex model from the shared settings', () => {
  const ready = vi.fn()
  registerStudioModelTierHandlers({}, {}, ready)
  const settings = new ManagedAgentModelSettings()
  settings.setModel(
    { agent: 'claude', sessionId: 'display', managedAgentId: 'claude-1' },
    { model: 'opus' }
  )
  settings.setModel(
    { agent: 'codex', sessionId: 'display', managedAgentId: 'codex-1' },
    { model: 'gpt-6.1-sol' }
  )
  attachSavedAgentModelSource(settings)
  const read = handlers.get('studioModelTiers:savedModel')
  if (!read) {
    throw new Error('missing saved-model handler')
  }
  expect(read({}, { agentId: 'claude-1' })).toBe('opus')
  expect(read({}, { agentId: 'codex-1' })).toBe('gpt-6.1-sol')
  expect(read({}, { agentId: 'nobody' })).toBeNull()
  expect(ready).toHaveBeenCalledTimes(3)
})
