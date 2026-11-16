import { isAbsolute } from 'node:path'

import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

export function rememberCodexThreadBinding(
  bindings: Map<string, NativeSessionBinding>,
  binding: NativeSessionBinding,
  response?: unknown
): void {
  const previous = bindings.get(binding.sessionId)
  if (binding.cwd) {
    bindings.set(binding.sessionId, { ...binding })
    return
  }
  if (previous?.cwd) {
    bindings.set(binding.sessionId, { ...binding, cwd: previous.cwd })
    return
  }
  if (!response || typeof response !== 'object') {
    bindings.set(binding.sessionId, { ...binding })
    return
  }
  const thread = (response as Record<string, unknown>).thread
  const cwd = thread && typeof thread === 'object' ? (thread as Record<string, unknown>).cwd : null
  bindings.set(
    binding.sessionId,
    typeof cwd === 'string' && isAbsolute(cwd) ? { ...binding, cwd } : { ...binding }
  )
}
