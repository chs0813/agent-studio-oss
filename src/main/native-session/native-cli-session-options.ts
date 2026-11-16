import type { ClaudeCompactWindowResolver } from './claude-auto-compact-window'
import type { ClaudeAiConnectorsResolver } from '../../shared/claude-ai-connectors'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import type { readClaudeContextCommand } from './claude-context-command'
import type { NativeSessionSpawn } from './native-session-process'
import type { StudioMcpResolver } from '../../shared/studio-mcp'
import type { ManagedAgentModelSettings } from './claude-agent-session-settings'

export type NativeCliSessionOptions = {
  resolveCompactWindow?: ClaudeCompactWindowResolver
  roomBrief?: true
  onRoomBriefFrame?: (frame: unknown) => void
  resolveMcpServers?: StudioMcpResolver
  pendingCreatesDirectory?: () => string
  /** Where Claude turn process ids survive a restart (native-cli-turn-ledger.ts). */
  turnLedgerFile?: () => string
  /** Where Claude sessions waiting for an idle compaction survive a restart. */
  idleCompactionsFile?: () => string
  /** Where Studio's permission-mode choice per Claude session survives a restart. */
  permissionModesFile?: () => string
  /** Model and thinking level shared with Codex. Same file as the Claude Agent settings. */
  agentModelSettings?: ManagedAgentModelSettings
  resolveClaudeAiConnectors?: ClaudeAiConnectorsResolver
  command?: string
  spawnProcess?: NativeSessionSpawn
  sessionIdFactory?: () => string
  readClaudeContext?: typeof readClaudeContextCommand
  resolveRoleContext?: (binding: NativeSessionBinding) => ManagedAgentRoleContext | null
  /** Tools for a session no Room bound any to: the Agent's own session. */
  resolveTools?: (binding: NativeSessionBinding) => NativeSessionToolSet | undefined
  recordRoleContext?: (
    binding: NativeSessionBinding,
    context: ManagedAgentRoleContext | null,
    turnId: string
  ) => void
}
