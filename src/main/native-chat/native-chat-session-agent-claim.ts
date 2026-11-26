import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

/** Names the managed Agent that owns a conversation whose queue rows carry no Agent id. */
export type NativeChatSessionAgentClaim = (binding: NativeSessionBinding) => string | undefined

/**
 * A conversation turned into an Agent keeps the queue rows it wrote before it had one
 * (user report, 2026-11-17: "永安检测项目" ran without a working mark). The Agent's recorded
 * provider session is the only proof of ownership; an ambiguous match claims nothing.
 */
export function claimNativeChatSessionsForAgents(
  agents: readonly Pick<ManagedAgentInstance, 'id' | 'system' | 'providerSession'>[]
): NativeChatSessionAgentClaim {
  const owners = new Map<string, string | null>()
  for (const agent of agents) {
    const sessionId = agent.providerSession?.id
    if (!sessionId) {
      continue
    }
    const key = `${agent.system}\n${sessionId}`
    owners.set(key, owners.has(key) ? null : agent.id)
  }
  return (binding) => owners.get(`${binding.agent}\n${binding.sessionId}`) ?? undefined
}
