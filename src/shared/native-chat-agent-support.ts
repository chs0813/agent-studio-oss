import type { SessionAgent } from './session-agent'

export type NativeChatTranscriptAgent = 'claude' | 'codex' | 'grok' | 'hermes' | 'omp'
export type NativeChatSendAgent =
  | 'claude'
  | 'codex'
  | 'grok'
  | 'hermes'
  | 'openclaw'
  | 'workbuddy'
  | 'antigravity'
  | 'opencode'

/** Agents whose transcripts the native chat view can parse and render, in the
 *  order the settings pane advertises them. */
export const NATIVE_CHAT_SUPPORTED_AGENT_LIST: readonly SessionAgent[] = [
  'claude',
  'openclaude',
  'codex',
  'grok',
  'hermes',
  'openclaw',
  'workbuddy',
  'antigravity',
  'opencode',
  'omp'
]

export const NATIVE_CHAT_SUPPORTED_AGENTS: ReadonlySet<string> = new Set(
  NATIVE_CHAT_SUPPORTED_AGENT_LIST
)

export function isNativeChatSupportedAgent(agent: string | null | undefined): boolean {
  return agent != null && NATIVE_CHAT_SUPPORTED_AGENTS.has(agent)
}

/** Agents with a real native send/abort adapter. Transcript-only agents may
 * still render history, but must not enable a composer without this bridge. */
export function isNativeChatSendSupportedAgent(
  agent: string | null | undefined
): agent is NativeChatSendAgent {
  return (
    agent === 'claude' ||
    agent === 'codex' ||
    agent === 'grok' ||
    agent === 'hermes' ||
    agent === 'openclaw' ||
    agent === 'workbuddy' ||
    agent === 'antigravity' ||
    agent === 'opencode'
  )
}

/** Antigravity chats run on Google's ACP server, which cannot resume a session of the `agy`
 *  CLI in a terminal pane, so such a pane never switches into the native chat view. */
export function nativeChatAttachesToTerminalAgent(agent: string | null | undefined): boolean {
  return isNativeChatSupportedAgent(agent) && agent !== 'antigravity'
}

/** Agents whose hook discloses no transcript path (`extractAgentProviderSession`),
 *  so native chat can only reach the session file by scanning a sessions root on
 *  a disk THIS process can read. Under Model-A SSH that disk is the wrong host,
 *  so the chat view must stay closed instead of loading forever. OpenCode’s
 *  ACP history also lives on the local execution host. */
export function nativeChatRequiresLocalTranscript(agent: string | null | undefined): boolean {
  const transcriptAgent = resolveNativeChatTranscriptAgent(agent)
  return agent === 'opencode' || transcriptAgent === 'grok' || transcriptAgent === 'omp'
}

/** True when the agent renders a digit-commit question selector that ignores
 *  typed label text (pasting "Blue" + Enter commits the highlighted FIRST
 *  option — STA-1860): Claude's AskUserQuestion and Codex 0.145's
 *  request_user_input card both behave this way, so answers must be delivered
 *  as per-option keystrokes. Other agents commit a pasted answer. */
export function shouldStepNativeChatAskAnswer(agent: string | null | undefined): boolean {
  const transcriptAgent = resolveNativeChatTranscriptAgent(agent)
  return transcriptAgent === 'claude' || transcriptAgent === 'codex'
}

export function resolveNativeChatTranscriptAgent(
  agent: string | null | undefined
): NativeChatTranscriptAgent | null {
  // Why: OpenClaude writes the Claude transcript format and layout even though
  // Orca preserves its distinct agent identity for launch and UI behavior.
  if (agent === 'claude' || agent === 'openclaude') {
    return 'claude'
  }
  if (agent === 'codex' || agent === 'grok' || agent === 'hermes' || agent === 'omp') {
    return agent
  }
  return null
}
