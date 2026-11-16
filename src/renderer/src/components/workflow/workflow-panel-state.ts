import type { TaskBusListResult } from '../../../../shared/agent-studio/task-bus-types'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { WorkflowRunRecord } from '../../../../shared/agent-studio/workflow-types'
import type { WorkflowDefinitionV2Summary } from '../../../../shared/agent-studio/workflow-v2-types'

export type WorkflowPanelState =
  | { status: 'loading' }
  | {
      status: 'ready'
      taskBus: TaskBusListResult
      agents: readonly ManagedAgentInstance[]
      runs: readonly WorkflowRunRecord[]
      /** The workflow definitions the left pane lists; a run belongs to one of these. */
      definitions: readonly WorkflowDefinitionV2Summary[]
    }
  | { status: 'error'; message: string }

export const EMPTY_TASK_BUS: TaskBusListResult = {
  enabled: false,
  dispatchEnabled: false,
  generatedAt: '',
  source: 'studio-task-ledger',
  deliveryModel: 'at-least-once-with-idempotent-consumer',
  tasks: []
}
