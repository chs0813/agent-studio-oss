import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import type { NativeSessionSpawn } from './native-session-process'
import type { NativeSessionOwner } from './native-session-owner'
import type { RoomMcpHttpEndpoint } from './room-mcp-http-endpoint'
import type { StudioMcpResolver } from '../../shared/studio-mcp'

/**
 * Everything one agent system needs to run on the standard ACP adapter. The adapter, its
 * per-session bridge and transport are shared; a system differs only in this record.
 */
export type StandardAcpProfile = {
  agent: NativeSessionBinding['agent']
  /** Name used in errors and the Room MCP server label. */
  label: string
  /** The CLI that speaks ACP over stdio, for one session's working directory. */
  launch: (binding: NativeSessionBinding) => {
    program: string
    args: string[]
    env?: NodeJS.ProcessEnv
  }
  /**
   * Re-select a loaded session's current model once. A session created by another front end
   * can carry a model reference only that front end resolves; selecting it again rebinds it.
   */
  reselectModelOnLoad?: boolean
  /**
   * A tool call the system announces only to ask approval, and then runs under a different id.
   * It and its later updates stay out of the chat; the approval card already shows the request.
   */
  isApprovalShadowCall?: (update: Record<string, unknown>) => boolean
  /** Session mode for conversations that carry Room tools (they run unattended). */
  toolSessionMode?: string
  /** Which native installation and profile owns a session (Rooms check it). */
  owner?: (binding: NativeSessionBinding) => NativeSessionOwner | null
  /** Durable locator recorded with a created session, when the system has one. */
  transcriptPath?: (sessionId: string) => string | undefined
  attachmentInput: NativeSessionAdapter['attachmentInput']
}

export type StandardAcpOptions = {
  resolveMcpServers?: StudioMcpResolver
  spawnProcess?: NativeSessionSpawn
  requestTimeoutMs?: number
  endpoint?: RoomMcpHttpEndpoint
  resolveRoleContext?: (binding: NativeSessionBinding) => ManagedAgentRoleContext | null
  /** Tools for a session no Room bound any to: the Agent's own session. */
  resolveTools?: (binding: NativeSessionBinding) => NativeSessionToolSet | undefined
  recordRoleContext?: (
    binding: NativeSessionBinding,
    context: ManagedAgentRoleContext | null,
    turnId: string
  ) => void
}
