import type { ManagedAgentWorkspaceSource } from '../native-session/managed-agent-workspace-host'
import type {
  ArtifactRef,
  ResultRef,
  ValueRef
} from '../../shared/agent-studio/collaboration-kernel-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { OrchestrationDb } from '../runtime/orchestration/db'
import type { WorkflowDataPlane } from '../workflow/workflow-data-plane'

export type NativeWorkflowExecutionAuthorityDeps = {
  verifyExecutionWorkspace?: (workspace: {
    workspaceId: string
    cwd: string
    executionHostId: string
  }) => Promise<void>
  orchestrationDb: OrchestrationDb
  agents: Partial<ManagedAgentWorkspaceSource> & {
    getManagedAgentInstances(): ManagedAgentInstance[]
  }
  nativeSessionAdapters: ReadonlyMap<string, NativeSessionAdapter>
  prepareAgentSession?: (agentId: string) => Promise<string>
  /** Aggregation and deferred-value resolver, required by admission only when used. */
  workflowDataPlane?: WorkflowDataPlane
  persistProviderResult?: (input: {
    reference: ResultRef
    message: NativeChatMessage
    valueRefs: ValueRef[]
    updatedAt: string
  }) => void
  persistProviderArtifacts?: (input: {
    workflowRunId: string
    taskId: string
    runId: string
    dispatchId: string
    attempts: number
    artifactRefs: ArtifactRef[]
    updatedAt: string
  }) => void
  /** Existing owner observes quiescence after durable writes; never drives provider work. */
  onRunSettled?: (workflowRunId: string) => void
  now?: () => Date
}
