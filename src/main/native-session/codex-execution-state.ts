import type {
  NativeSessionBinding,
  NativeSessionExecutionState
} from '../../shared/native-session-adapter-types'
import { sameCodexWorkspace } from './codex-durable-turn'
import { asRecord } from '../ai-vault/session-scanner-values'

export async function inspectCodexExecutionState(
  binding: NativeSessionBinding,
  state: {
    connection: () => unknown
    owned: () => boolean
    busy: () => boolean
    request: (method: string, params: Record<string, unknown>) => Promise<unknown>
  }
): Promise<NativeSessionExecutionState> {
  if (binding.agent !== 'codex') {
    return 'unverifiable'
  }
  const connection = state.connection()
  const { owned, busy } = state
  if (busy()) {
    return 'live'
  }
  if (!owned()) {
    return 'unverifiable'
  }
  try {
    const response = await state.request('thread/read', {
      threadId: binding.sessionId,
      includeTurns: false
    })
    const thread = asRecord(asRecord(response)?.thread)
    if (busy()) {
      return 'live'
    }
    if (
      !owned() ||
      state.connection() !== connection ||
      thread?.id !== binding.sessionId ||
      (binding.cwd && !sameCodexWorkspace(thread.cwd, binding.cwd))
    ) {
      return 'unverifiable'
    }
    const status = asRecord(thread.status)?.type
    return status === 'active' ? 'live' : status === 'idle' ? 'exited' : 'unverifiable'
  } catch {
    return 'unverifiable'
  }
}
