import {
  createTaskBusListResult,
  isTaskBusReadModelEnabled,
  type TaskBusListResult,
  type TaskBusRecord
} from '../../shared/agent-studio/task-bus-types'
import { taskBusReferenceScopeId } from './task-bus-native-event-refs'

/** Main-owned read projection over Studio's ledger; never reads Orca's task DB. */
export class TaskBusReadModel {
  constructor(
    private readonly source: { getTaskBusRecords: () => TaskBusRecord[] },
    private readonly enabled: () => boolean = isTaskBusReadModelEnabled
  ) {}

  listTasks(): TaskBusListResult {
    const enabled = this.enabled()
    const result = createTaskBusListResult(
      enabled ? this.source.getTaskBusRecords() : [],
      enabled,
      false
    )
    return {
      ...result,
      tasks: result.tasks.map((task) => ({
        ...task,
        referenceScopeId: taskBusReferenceScopeId(task)
      }))
    }
  }
}

export function createTaskBusReadModel(
  source: { getTaskBusRecords: () => TaskBusRecord[] },
  enabled?: () => boolean
): TaskBusReadModel {
  return new TaskBusReadModel(source, enabled)
}
