import type { AgentType } from './agent-status-types'
import {
  getHostClaimedNativeChatCommands,
  getVerifiedNativeChatCommands
} from './native-chat-agent-profiles'

/**
 * What the chat host does with a typed `/…` draft in a provider-run chat.
 *
 * Why this exists: a provider session has no TUI to type into, so a slash command sent as
 * message text reaches the model as literal prose. Commands that mean "act on the session"
 * (`/clear`, `/new`, `/model`, …) did nothing but cost a turn. Every draft now takes exactly one
 * of these routes, decided here for all agents instead of per command in the composer.
 *
 * - `text`: the agent's own harness expands it (skills, custom commands, `/compact` on Claude) or
 *   it is not a command the host knows, so it goes through as an ordinary message.
 * - `renew`: the command replaces the conversation; the host starts a fresh session for the
 *   same Agent and rebinds the chat to it.
 * - `host`: the command is the host's to run through the adapter's `runSessionCommand`; an
 *   adapter that does not implement it answers `native_session_command_unsupported`, which the
 *   composer shows instead of sending the draft to the model.
 */
export type NativeChatSlashRoute =
  | { kind: 'text' }
  | { kind: 'renew'; name: string }
  | { kind: 'host'; name: string; argument: string }

/** Commands that replace the conversation, whatever the agent's own TUI calls them. */
const SESSION_REPLACING_COMMANDS: ReadonlySet<string> = new Set(['clear', 'new'])

/** Commands the chat host runs for every agent, whatever the agent's catalog says. */
const STUDIO_OWNED_COMMANDS: ReadonlySet<string> = new Set(['add-dir'])

export function parseSlashDraft(draft: string): { name: string; argument: string } | null {
  const trimmed = draft.trim()
  const match = /^\/([A-Za-z][\w:-]*)(?:\s+([\s\S]*))?$/.exec(trimmed)
  if (!match?.[1]) {
    return null
  }
  return { name: match[1].toLowerCase(), argument: (match[2] ?? '').trim() }
}

export function routeNativeChatSlashDraft(agent: AgentType, draft: string): NativeChatSlashRoute {
  const parsed = parseSlashDraft(draft)
  if (!parsed) {
    return { kind: 'text' }
  }
  const { name, argument } = parsed
  // Studio owns `/add-dir` for every agent: a headless agent cannot run it from message text
  // (Claude answers "isn't available in this environment"), and sending it to the model as prose
  // looks accepted while nothing changes. Adapters without a directory mechanism refuse it.
  if (STUDIO_OWNED_COMMANDS.has(name)) {
    return { kind: 'host', name, argument }
  }
  const catalog = getVerifiedNativeChatCommands(agent)
  const known = catalog.some((command) => command.name === name)
  // `/clear` is universal; `/new` only where the agent's catalog documents it.
  if (SESSION_REPLACING_COMMANDS.has(name) && (name === 'clear' || known)) {
    return { kind: 'renew', name }
  }
  const claimed = getHostClaimedNativeChatCommands(agent).some((command) => command.name === name)
  return claimed ? { kind: 'host', name, argument } : { kind: 'text' }
}
