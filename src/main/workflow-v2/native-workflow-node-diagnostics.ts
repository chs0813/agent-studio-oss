import { startSpan } from '../observability/tracer'
import { studioDiagnosticRef } from '../observability/studio-diagnostic-fields'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

export function recordNativeWorkflowNodeDiagnostic(input: {
  getStatus: () => string | undefined
  workflowRunId: string
  nodeId: string
  targetAgentId: string
  providerBinding: NativeSessionBinding
  durationMs: number
}): void {
  try {
    const status = input.getStatus() ?? 'unknown'
    const span = startSpan('workflow.native_node_turn', {
      kind: 'internal',
      attributes: {
        run_ref: studioDiagnosticRef(input.workflowRunId),
        node_ref: studioDiagnosticRef(input.nodeId),
        managed_agent_ref: studioDiagnosticRef(input.targetAgentId),
        session_ref: studioDiagnosticRef(input.providerBinding.sessionId),
        provider: input.providerBinding.agent,
        node_status: status,
        duration_ms: Math.max(0, Math.round(input.durationMs))
      }
    })
    if (status === 'completed') {
      span.end()
    } else {
      span.fail('workflow_native_node_not_completed')
    }
  } catch {
    // Optional diagnostics cannot replace the workflow result.
  }
}
