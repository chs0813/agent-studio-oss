import { expect, it } from 'vitest'
import type { ManagedAgentInstance, ManagedAgentSystem } from '../../shared/managed-agent-types'
import { resolveNativeWorkflowNodeProvider } from './native-workflow-provider-resolution'
import { agent, createNativeAdapter } from '../native-session/native-session-adapter.fixture'

const systems: ManagedAgentSystem[] = ['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy']

it.each(systems)('resolves %s for n8n/native workflow execution without a UI tab', (system) => {
  const target: ManagedAgentInstance = {
    ...agent,
    system,
    tabId: null,
    workspaceId: 'global-floating-terminal',
    workspacePath: process.cwd(),
    providerSession: { key: 'session_id', id: 'native-session' }
  }
  const { adapter } = createNativeAdapter()
  adapter.sendWithReceipt = async () => {
    throw new Error('Provider resolution must not dispatch')
  }
  const resolved = resolveNativeWorkflowNodeProvider(
    {
      agents: { getManagedAgentInstances: () => [target] },
      nativeSessionAdapters: new Map([[system, adapter]])
    },
    {
      workspaceId: target.workspaceId,
      targetAgentId: target.id,
      prompt: 'Review the exact draft',
      maxAttempts: 1
    }
  )
  expect(resolved.providerBinding).toMatchObject({
    agent: system,
    managedAgentId: target.id,
    sessionId: 'native-session'
  })
  expect(resolved.executionAuthority.approvedRoot).toBe(process.cwd())
  expect(() =>
    resolveNativeWorkflowNodeProvider(
      {
        agents: { getManagedAgentInstances: () => [target] },
        nativeSessionAdapters: new Map([[system, adapter]])
      },
      {
        workspaceId: target.workspaceId,
        targetAgentId: target.id,
        prompt: 'Task',
        maxAttempts: 1,
        nativeSessionMode: 'isolated'
      }
    )
  ).toThrow('workflow_native_isolated_session_preparation_required')
})
