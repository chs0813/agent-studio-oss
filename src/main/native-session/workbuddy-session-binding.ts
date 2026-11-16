import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { localPathsEqual } from '../local-path-identity'

export function checkWorkBuddySessionBinding(
  binding: NativeSessionBinding,
  existing?: { binding: NativeSessionBinding }
): void {
  if (binding.agent !== 'workbuddy' || !binding.cwd?.trim()) {
    throw new Error('workbuddy_session_binding_invalid')
  }
  if (
    existing &&
    (existing.binding.sessionId !== binding.sessionId ||
      !localPathsEqual(existing.binding.cwd, binding.cwd) ||
      existing.binding.agentInstanceId !== binding.agentInstanceId ||
      existing.binding.sourceSessionId !== binding.sourceSessionId ||
      existing.binding.managedAgentId !== binding.managedAgentId)
  ) {
    throw new Error('native_session_binding_conflict')
  }
}

export function reserveWorkBuddyWriter(writing: Set<string>, binding: NativeSessionBinding): void {
  checkWorkBuddySessionBinding(binding)
  if (writing.has(binding.sessionId)) {
    throw new Error('native_session_busy')
  }
  writing.add(binding.sessionId)
}
