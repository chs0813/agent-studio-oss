import { describe, expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { StudioAgentSessionSettingsService } from './studio-agent-session-settings'

function picker(
  id: string,
  category: 'model' | 'thought_level',
  current: string,
  values: string[]
) {
  const option: SessionOptionDescriptor = {
    id,
    label: id,
    category,
    settable: true,
    valueSource: 'reported',
    transport: 'agent-session',
    kind: {
      type: 'select',
      currentValue: current,
      choices: values.map((value) => ({ value, label: value.toUpperCase() }))
    }
  }
  return option
}

function fixture(withSession = true) {
  const state = { model: 'flash', effort: 'low' }
  const options = () => [
    picker('model', 'model', state.model, ['flash', 'pro']),
    picker('thought_level', 'thought_level', state.effort, ['low', 'high'])
  ]
  const set = vi.fn(async (_binding: NativeSessionBinding, id: string, value: unknown) => {
    if (id === 'model') {
      state.model = String(value)
    }
    if (id === 'thought_level') {
      state.effort = String(value)
    }
    return snapshot()
  })
  const snapshot = () => ({ options: options(), commands: [], approvals: [] })
  const adapter = { getSessionControls: vi.fn(async () => snapshot()), setSessionControl: set }
  const agent: ManagedAgentInstance = {
    id: 'agent-1',
    system: 'antigravity',
    displayName: 'Agent',
    workspaceId: 'w',
    workspacePath: null,
    createdAt: '2026-11-18T00:00:00.000Z',
    lastOpenedAt: null,
    tabId: null,
    ...(withSession ? { providerSession: { key: 'session_id', id: 'session-1' } } : {})
  }
  const room: NativeSessionBinding = { agent: 'antigravity', sessionId: 'room-session' }
  const service = new StudioAgentSessionSettingsService({
    agents: () => [agent],
    // SAFETY: tests exercise only the two control methods.
    adapter: () => adapter,
    roomBindings: () => (withSession ? [room] : [])
  })
  return { service, set, state }
}

describe('StudioAgentSessionSettingsService', () => {
  it("reads the model and thinking level from the Agent's own session picker", async () => {
    const { service } = fixture()
    expect(await service.read('agent-1')).toEqual({
      model: 'flash',
      effort: 'low',
      models: [
        { value: 'flash', label: 'FLASH' },
        { value: 'pro', label: 'PRO' }
      ],
      efforts: [
        { value: 'low', label: 'LOW' },
        { value: 'high', label: 'HIGH' }
      ]
    })
  })

  it('is null before the Agent has any conversation', async () => {
    expect(await fixture(false).service.read('agent-1')).toBeNull()
  })

  it('moves its own and its Room conversations to the chosen model and level', async () => {
    const { service, set } = fixture()
    expect(await service.save({ agentId: 'agent-1', model: 'pro', effort: 'high' })).toBe(0)
    const sessions = set.mock.calls.map(([binding, id]) => `${binding.sessionId}:${id}`)
    expect(sessions).toContain('session-1:model')
    expect(sessions).toContain('session-1:thought_level')
    expect(set.mock.calls.every(([binding]) => binding.managedAgentId === 'agent-1')).toBe(true)
  })
})
