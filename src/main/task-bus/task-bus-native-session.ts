import { createHash } from 'node:crypto'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

/** Stable identity shared by native execution and artifact readers. */
export function nativeSessionRef(binding: NativeSessionBinding): string {
  return createHash('sha256')
    .update(['native-session', binding.agent, binding.sessionId].join('\u0000'))
    .digest('hex')
    .slice(0, 24)
}

export { nativeSessionBindingForManagedAgent } from './task-bus-native-session-binding'
