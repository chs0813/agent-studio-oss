import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import type { N8nStudioSourceTask } from './n8n-studio-source-validation'
import { N8nFrozenNativeBindingSchema } from './n8n-frozen-native-binding'
import { nativeIdentitiesFromExecution, type N8nExecutionSnapshot } from './n8n-execution-snapshot'
import { n8nNativeTaskPromptText } from './n8n-native-task-workflow'

type FrozenTask = NonNullable<N8nWorkflowLaunch['tasks']>[number]
export type N8nWorkflowBindingHost = {
  workflowBinding(
    agentId: string,
    workspaceId?: string
  ): NativeSessionBinding | Promise<NativeSessionBinding>
}

/** Reuse one frozen session per Agent/workspace; each stage keeps its own admitted identity. */
export async function freezeN8nWorkflowTasks(
  tasks: N8nStudioSourceTask[],
  host: N8nWorkflowBindingHost,
  existing?: N8nWorkflowLaunch | null
): Promise<FrozenTask[]> {
  if (existing) {
    const frozen = existing.tasks ?? [
      {
        nodeId: existing.nodeId,
        binding: existing.binding,
        prompt: existing.prompt
      }
    ]
    if (
      frozen.length !== tasks.length ||
      frozen.some(
        (value, index) =>
          value.nodeId !== tasks[index]?.nodeId ||
          value.prompt !==
            n8nNativeTaskPromptText(
              tasks[index].config.promptTemplate,
              tasks[index].config.output
            ) ||
          value.binding.managedAgentId !== tasks[index]?.config.target.agentId
      )
    ) {
      throw new Error('n8n_workflow_launch_tasks_unverifiable')
    }
    return frozen
  }
  const bindings = new Map<string, Promise<NativeSessionBinding>>()
  return Promise.all(
    tasks.map(async (task) => {
      const { target, legacyWorkspaceId, promptTemplate } = task.config
      const key = JSON.stringify([target.agentId, legacyWorkspaceId ?? null])
      let binding = bindings.get(key)
      if (!binding) {
        binding = Promise.resolve(host.workflowBinding(target.agentId, legacyWorkspaceId))
        bindings.set(key, binding)
      }
      const frozen = N8nFrozenNativeBindingSchema.parse(await binding)
      if (frozen.managedAgentId !== target.agentId) {
        throw new Error('n8n_workflow_binding_agent_mismatch')
      }
      return {
        nodeId: task.nodeId,
        binding: frozen,
        prompt: n8nNativeTaskPromptText(promptTemplate, task.config.output)
      }
    })
  )
}

/** A frozen later task is not admitted until the original n8n execution reaches its identity node. */
export function assertN8nWorkflowStageReached(
  launch: N8nWorkflowLaunch,
  execution: N8nExecutionSnapshot,
  nodeId: string
) {
  if (!launch.tasks) {
    return
  }
  const task = frozenN8nWorkflowTask(launch, nodeId)
  if (
    !task ||
    !nativeIdentitiesFromExecution(execution).some(
      (identity) =>
        identity.executionId === execution.id &&
        identity.engineConnectionId === launch.engineConnectionId &&
        identity.nodeId === nodeId &&
        identity.requestId === 'first' &&
        identity.managedAgentId === task.binding.managedAgentId
    )
  ) {
    throw new Error('n8n_workflow_stage_not_reached')
  }
}

export function frozenN8nWorkflowTask(launch: N8nWorkflowLaunch, nodeId: string) {
  return launch.tasks
    ? launch.tasks.find((task) => task.nodeId === nodeId)
    : nodeId === launch.nodeId
      ? { nodeId: launch.nodeId, binding: launch.binding, prompt: launch.prompt }
      : undefined
}
