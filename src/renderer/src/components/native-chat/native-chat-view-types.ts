import type { SessionAgent } from '../../../../shared/session-agent'
import type { NativeChatSession } from '../../../../shared/native-chat-types'
import type { NativeChatContextMenuActions } from './use-native-chat-context-menu'
import type { AgentProviderSessionMetadata } from '../../../../shared/agent-session-resume'
import type { TerminalTab } from '../../../../shared/terminal-tab-types'

export type NativeChatBridgeViewProps = {
  mode?: 'bridge'
  /** The terminal tab hosting the agent. paneKey is `${tabId}:${leafId}`. */
  terminalTabId: string
  /** Whether the hosted terminal surface is currently visible. */
  isVisible: boolean
  /** This pane's split group holds focus; a revealed sibling column must not take the caret. */
  isFocusedGroup: boolean
  /** Specific split leaf this chat surface replaces. */
  paneKey?: string
  /** PTY bound to `paneKey`, used for composer and interactive-card sends. */
  targetPtyId?: string | null
  /** Launch-time agent hint from the TerminalTab, when Orca started one. */
  launchAgent?: SessionAgent | null
  /** Trusted title/foreground fallback for manually-started agents. */
  resolvedAgent?: SessionAgent | null
  /** Whether this pane owns the tab's launch draft; false for split siblings. */
  ownsTabWideLaunchDraft: boolean
  /** Return this pane to the hosted terminal surface. */
  onSwitchToTerminal?: () => void
  /** Current xterm screen reader used to recover agent-reported session state. */
  readTerminalScreen?: () => string | null
  contextMenuActions?: Omit<NativeChatContextMenuActions, 'onPaste'>
  /** A chat shown without a terminal tab: its Agent, session and folder come from this
   *  record instead of a tab lookup, and `terminalTabId` is the record's id. */
  standaloneTab?: TerminalTab
  /** Called when a managed Codex chat had to be (re)created, so the record follows it. */
  onStandaloneProviderSession?: (providerSession: AgentProviderSessionMetadata) => void
}

export type NativeChatResolvedViewProps = {
  paneKey: string
  agent: NativeChatSession['agent']
  sessionId: string | null
  transcriptPath: string | null
  providerSession?: AgentProviderSessionMetadata | null
  managedAgentId?: string | null
  startupCwd?: string | null
  isVisible: boolean
  /** This pane's split group holds focus; a revealed sibling column must not take the caret. */
  isFocusedGroup: boolean
  targetPtyId: string | null
  terminalTabId: string
  ownsTabWideLaunchDraft: boolean
  onSwitchToTerminal?: () => void
  readTerminalScreen?: () => string | null
  contextMenuActions?: Omit<NativeChatContextMenuActions, 'onPaste'>
}

export type NativeChatViewProps = NativeChatBridgeViewProps
