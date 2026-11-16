import { z } from 'zod'
import type { NativeSessionBinding } from './native-session-adapter-types'
import type { NativeChatMessage } from './native-chat-types'
const id = z.string().min(1).max(240)
export const StudioWorkflowNodeHistoryInputSchema = z
  .object({ ticketId: id, runId: id, nodeId: id })
  .strict()
export type StudioWorkflowNodeHistoryInput = z.infer<typeof StudioWorkflowNodeHistoryInputSchema>
export type StudioWorkflowNodeHistoryResponse =
  | {
      available: true
      ticketId: string
      runId: string
      nodeId: string
      source: { binding: NativeSessionBinding; workspaceId: string; executionHostId: string }
      messages: NativeChatMessage[]
    }
  | {
      available: false
      reason:
        | 'workflow_binding_unverified'
        | 'workflow_node_not_found'
        | 'workflow_node_not_started'
        | 'workflow_session_remote'
        | 'workflow_history_unsupported'
        | 'workflow_history_not_found'
        | 'workflow_history_read_failed'
        | 'workflow_session_changed'
    }
