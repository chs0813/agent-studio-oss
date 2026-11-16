import { describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { agent, createNativeAdapter } from '../native-session/native-session-adapter.fixture'
import { resolveNativeWorkflowNodeProvider } from './native-workflow-provider-resolution'

it('rejects a disabled source before creating a new isolated workflow session', () => {
  const { adapter } = createNativeAdapter()
  const deps = {
    agents: { getManagedAgentInstances: () => [{ ...agent, disabled: true }] },
    nativeSessionAdapters: new Map([[agent.system, adapter]])
  }
  expect(() =>
    resolveNativeWorkflowNodeProvider(deps, {
      workspaceId: agent.workspaceId,
      targetAgentId: agent.id,
      prompt: 'Reply OK',
      maxAttempts: 1
    })
  ).toThrow('managed_agent_disabled')
  expect(adapter.resume).not.toHaveBeenCalled()
})

describe('accepted workflow identity after Agent disable', () => {
  it('retains its original provider binding without blocking historical continuation', () => {
    const { adapter } = createNativeAdapter()
    const existing: ManagedAgentInstance = {
      ...agent,
      disabled: true,
      workspaceId: 'global-floating-terminal',
      providerSession: { key: 'session_id', id: 'original-session' }
    }
    const deps = {
      agents: { getManagedAgentInstances: () => [existing] },
      nativeSessionAdapters: new Map([
        [agent.system, { ...adapter, sendWithReceipt: async () => ({ turnId: 'turn' }) }]
      ])
    }
    const resolved = resolveNativeWorkflowNodeProvider(
      deps,
      {
        workspaceId: existing.workspaceId,
        targetAgentId: agent.id,
        prompt: 'Reply OK',
        maxAttempts: 1
      },
      { target_agent_id: agent.id, provider: agent.system, provider_session_id: 'original-session' }
    )
    expect(resolved.providerBinding).toMatchObject({
      managedAgentId: agent.id,
      sessionId: 'original-session'
    })
    expect(adapter.resume).not.toHaveBeenCalled()
    expect(adapter.send).not.toHaveBeenCalled()
  })
})
