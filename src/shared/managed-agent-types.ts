import type { AgentProviderSessionMetadata } from './agent-session-resume'
import {
  isNativeChatSendSupportedAgent,
  type NativeChatSendAgent
} from './native-chat-agent-support'

/**
 * Studio-owned identity for a long-lived managed Agent. This deliberately
 * contains no credential, PTY, or provider-auth material: those remain owned
 * by the selected runtime and are only attached as resumable session metadata.
 */
export type ManagedAgentSystem = NativeChatSendAgent
export const MANAGED_CODEX_READONLY_LAUNCH_ARGV = [
  '--sandbox',
  'read-only',
  '--ask-for-approval',
  'on-request'
] as const
export type ManagedCodexSessionLifecycle = 'pending_first_turn' | 'dispatching' | 'durable'

export function isManagedCodexSessionLifecycle(
  value: unknown
): value is ManagedCodexSessionLifecycle {
  return value === 'pending_first_turn' || value === 'dispatching' || value === 'durable'
}

export type ManagedAgentInstance = {
  id: string
  system: ManagedAgentSystem
  displayName: string
  /** Stops new task admission; existing sessions and accepted work remain readable. */
  disabled?: boolean
  workspaceId: string
  workspacePath: string | null
  createdAt: string
  lastOpenedAt: string | null
  tabId: string | null
  /** Explicit name mapping for a discovered native group, including its execution owner. */
  nativeGroupKey?: string
  /** Non-secret, allowlisted Grok CLI model alias pinned when this Agent is
   *  first launched. Provider auth and endpoint configuration remain native. */
  /** Existing OpenClaw profile selected from the discovered Agent directory. */
  openClawAgentId?: string
  /** Fixed at creation; omitted means inherit the native Codex policy. */
  codexSandboxMode?: 'read-only'
  providerSession?: AgentProviderSessionMetadata
  /** Earlier provider sessions this Agent renewed away from, oldest first. Kept by persistence;
   *  see managed-agent-retired-sessions. */
  retiredProviderSessionIds?: string[]
  /** A Codex thread has no resumable rollout until its first turn starts. */
  providerSessionLifecycle?: ManagedCodexSessionLifecycle
}

export type ManagedAgentInstanceUpdate = Partial<
  Pick<
    ManagedAgentInstance,
    | 'displayName'
    | 'disabled'
    | 'lastOpenedAt'
    | 'tabId'
    | 'workspaceId'
    | 'workspacePath'
    | 'providerSession'
    | 'providerSessionLifecycle'
  >
>

export function isManagedAgentSystem(value: unknown): value is ManagedAgentSystem {
  return typeof value === 'string' && isNativeChatSendSupportedAgent(value)
}

export function isNativeAgentGroupKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096
}
