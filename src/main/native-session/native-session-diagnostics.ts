import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import { startSpan, type ActiveSpan } from '../observability/tracer'
import {
  studioDiagnosticErrorCode,
  studioDiagnosticRef
} from '../observability/studio-diagnostic-fields'

function bindingAttributes(binding: NativeSessionBinding): Record<string, unknown> {
  return {
    agent: binding.agent,
    session_ref: studioDiagnosticRef(binding.sessionId),
    managed_agent_ref: studioDiagnosticRef(binding.managedAgentId),
    agent_instance_ref: studioDiagnosticRef(binding.agentInstanceId),
    has_cwd: Boolean(binding.cwd),
    has_transcript_path: Boolean(binding.transcriptPath)
  }
}

export function startNativeSessionOperationSpan(
  operation: 'create' | 'send' | 'abort',
  binding: NativeSessionBinding
): ActiveSpan {
  return startSpan(`native_chat.${operation}`, {
    kind: 'ipc',
    attributes: bindingAttributes(binding)
  })
}

export function recordNativeSessionEvent(event: NativeSessionEvent): void {
  const span = startSpan('native_chat.event', {
    kind: 'internal',
    attributes: {
      ...bindingAttributes(event.binding),
      lifecycle_state: event.lifecycle?.state ?? 'none',
      turn_ref: studioDiagnosticRef(event.lifecycle?.turnId),
      has_message: Boolean(event.message),
      message_ref: studioDiagnosticRef(event.message?.id),
      message_role: event.message?.role,
      message_source: event.message?.source,
      message_has_timestamp: event.message ? event.message.timestamp !== null : undefined,
      message_count: event.messages?.length ?? 0,
      has_error: Boolean(event.error)
    }
  })
  if (event.error) {
    const code = studioDiagnosticErrorCode(event.error, 'native_chat_provider_error')
    span.setAttribute('error_code', code)
    span.fail(code)
  } else {
    span.end()
  }
}
