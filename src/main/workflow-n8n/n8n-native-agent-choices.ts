import type { NativeHostDependencies } from './n8n-native-host-dependencies'
import type { N8nWorkflowAgentChoice } from '../../shared/workflow-n8n-agent-workflow'
import { nativeSessionBindingForManagedAgent } from '../task-bus/task-bus-native-session-binding'

export function n8nNativeAgentChoices(
  deps: Pick<NativeHostDependencies, 'store' | 'adapters'>
): N8nWorkflowAgentChoice[] {
  return deps.store.getManagedAgentInstances().map((agent) => {
    const binding = nativeSessionBindingForManagedAgent(agent, deps.store)
    return {
      id: agent.id,
      displayName: agent.displayName,
      system: agent.system,
      available: Boolean(
        !agent.disabled && binding?.cwd && binding.sessionId && deps.adapters.has(agent.system)
      )
    }
  })
}

export function n8nWorkflowAgentBinding(
  deps: Pick<NativeHostDependencies, 'store' | 'adapters'>,
  agentId: string,
  workspaceId?: string
) {
  const agent = deps.store.getManagedAgentInstances().find((value) => value.id === agentId)
  if (
    !agent ||
    agent.disabled ||
    (workspaceId && agent.workspaceId !== workspaceId) ||
    !deps.adapters.has(agent.system)
  ) {
    throw new Error('n8n_workflow_native_binding_unavailable')
  }
  const binding = nativeSessionBindingForManagedAgent(agent, deps.store)
  if (!binding) {
    throw new Error('n8n_agent_task_binding_unavailable')
  }
  return binding
}
