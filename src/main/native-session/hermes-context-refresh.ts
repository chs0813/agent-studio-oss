import { parseHermesContextUsage } from '../../shared/native-chat-context-usage'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'

/** Reads a Hermes session's context breakdown and publishes it; failures are ignored. */
export async function refreshHermesContext(
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>,
  emit: (event: NativeSessionEvent) => void,
  binding: NativeSessionBinding,
  runtimeSessionId: string
): Promise<void> {
  try {
    const result = await request('session.context_breakdown', { session_id: runtimeSessionId })
    const contextUsage = parseHermesContextUsage(result, new Date().toISOString())
    if (contextUsage) {
      emit({ binding, contextUsage })
    }
  } catch {
    // Context telemetry is optional and must not make a resumable chat unavailable.
  }
}
