import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { writeFileAtomically } from '../codex-accounts/fs-utils'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

/** Read by the machine's claude-mem router; one memory partition per Agent, not per session. */
export const AGENT_MEMORY_SESSION_LINKS_FILE = join(
  homedir(),
  '.claude-mem',
  'agent-session-links.json'
)

const MEMORY_CLIENTS: Partial<Record<NativeSessionBinding['agent'], string>> = {
  claude: 'claude-code',
  codex: 'codex'
}

type Links = {
  agents: Record<string, { client: string; anchor: string }>
  sessions: Record<string, string>
}

function readLinks(file: string): Links {
  if (!existsSync(file)) {
    return { agents: {}, sessions: {} }
  }
  const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('agents' in parsed) ||
    !('sessions' in parsed)
  ) {
    throw new Error('agent_memory_links_invalid')
  }
  const { agents, sessions } = parsed
  if (typeof agents !== 'object' || agents === null || typeof sessions !== 'object' || !sessions) {
    throw new Error('agent_memory_links_invalid')
  }
  return { agents: { ...agents }, sessions: { ...sessions } }
}

/**
 * Tie a native session a managed Agent runs (private chat, each Room, a renewed conversation) to
 * that Agent's first session, so every session of one Agent shares one memory. The anchor is set
 * once and never moves.
 */
export function linkAgentMemorySession(
  binding: NativeSessionBinding,
  agent: { id: string; providerSession?: { id?: string | null } | null },
  file = AGENT_MEMORY_SESSION_LINKS_FILE
): void {
  const client = MEMORY_CLIENTS[binding.agent]
  if (!client || !binding.sessionId) {
    return
  }
  const links = readLinks(file)
  const sessionKey = `${client}:${binding.sessionId}`
  const known = links.agents[agent.id]
  if (known?.client === client && links.sessions[sessionKey] === agent.id) {
    return
  }
  if (!known) {
    links.agents[agent.id] = {
      client,
      anchor: agent.providerSession?.id || binding.sessionId
    }
  } else if (known.client !== client) {
    return
  }
  links.sessions[sessionKey] = agent.id
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileAtomically(file, `${JSON.stringify(links, null, 2)}\n`, { mode: 0o600 })
}
