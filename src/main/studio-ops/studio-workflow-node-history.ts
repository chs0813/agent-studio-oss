import {
  StudioWorkflowNodeHistoryInputSchema,
  type StudioWorkflowNodeHistoryResponse
} from '../../shared/studio-workflow-node-history'
import { resolveNativeChatTranscriptAgent } from '../../shared/native-chat-agent-support'
import { nativeChatHistoryLimit } from '../../shared/native-chat-history-limit'
import { readNativeChatTranscriptCached } from '../native-chat/transcript-read-cache'
import { readStudioOrchestrationOwner } from '../startup/studio-orchestration-owner'
import type { StudioWorkflowRuns } from '../workflow-v2/studio-workflow-runs'
import type { NativeWorkflowExecutionAuthority } from '../workflow-v2/native-workflow-execution-authority'

type Sources = {
  readWorkflow: StudioWorkflowRuns['readTicketExecution']
  readNode: NativeWorkflowExecutionAuthority['readNodeSession']
  readTranscript: typeof readNativeChatTranscriptCached
}
export async function readStudioWorkflowNodeHistory(
  input: unknown,
  sources?: Sources
): Promise<StudioWorkflowNodeHistoryResponse> {
  const request = StudioWorkflowNodeHistoryInputSchema.parse(input)
  const deps: Sources = sources ?? {
    readWorkflow: (id) =>
      readStudioOrchestrationOwner()?.workflowRuns?.readTicketExecution(id) ?? null,
    readNode: (runId, nodeId) =>
      readStudioOrchestrationOwner()?.nativeWorkflowAuthority.readNodeSession(runId, nodeId) ??
      null,
    readTranscript: readNativeChatTranscriptCached
  }
  try {
    const facts = deps.readWorkflow(request.ticketId)
    if (!facts || facts.run.workflowRunId !== request.runId) {
      return { available: false, reason: 'workflow_binding_unverified' }
    }
    if (!facts.run.nodes.some((node) => node.nodeId === request.nodeId)) {
      return { available: false, reason: 'workflow_node_not_found' }
    }
    const source = deps.readNode(request.runId, request.nodeId)
    if (!source) {
      return { available: false, reason: 'workflow_node_not_started' }
    }
    if (source.executionHostId !== 'local') {
      return { available: false, reason: 'workflow_session_remote' }
    }
    if (!resolveNativeChatTranscriptAgent(source.binding.agent)) {
      return { available: false, reason: 'workflow_history_unsupported' }
    }
    // The cached transcript reader resolves files and decodes bytes only. Adapter history can resume a process.
    let result: Awaited<ReturnType<Sources['readTranscript']>>
    try {
      result = await deps.readTranscript(
        source.binding.agent,
        source.binding.sessionId,
        source.binding.transcriptPath ?? undefined
      )
    } catch {
      return { available: false, reason: 'workflow_history_read_failed' }
    }
    if ('error' in result) {
      return {
        available: false,
        reason: result.notFound ? 'workflow_history_not_found' : 'workflow_history_read_failed'
      }
    }
    const current = deps.readWorkflow(request.ticketId)
    if (
      !current ||
      current.run.workflowRunId !== request.runId ||
      JSON.stringify(deps.readNode(request.runId, request.nodeId)) !== JSON.stringify(source)
    ) {
      return { available: false, reason: 'workflow_session_changed' }
    }
    return {
      available: true,
      ...request,
      source,
      messages: result.messages.slice(-nativeChatHistoryLimit())
    }
  } catch {
    return { available: false, reason: 'workflow_binding_unverified' }
  }
}
