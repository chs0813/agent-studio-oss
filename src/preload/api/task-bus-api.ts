import type { TaskBusListResult } from '../../shared/agent-studio/task-bus-types'
import type {
  SessionArtifactQueryRequest,
  SessionArtifactQueryResult
} from '../../shared/agent-studio/session-artifact-query'

export type TaskBusApi = {
  list: () => Promise<TaskBusListResult>
  listSessionArtifacts: (
    request: SessionArtifactQueryRequest
  ) => Promise<SessionArtifactQueryResult>
}
