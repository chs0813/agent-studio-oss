import type { NativeSessionBinding } from '../../src/shared/native-session-adapter-types'
import {
  resolveManagedAgentRoleContext,
  type ManagedAgentRoleContextStore
} from '../../src/main/native-session/managed-agent-role-context'

/** Reproduce the original native sender's applied prompt for a read-only receipt probe. */
export function businessExecutorReceiptPrompt(
  binding: NativeSessionBinding,
  text: string,
  store: ManagedAgentRoleContextStore
): string {
  if (binding.agent !== 'hermes') {
    return text
  }
  const context = resolveManagedAgentRoleContext(store, binding)
  return context ? `${context.text}\n\n${text}` : text
}
