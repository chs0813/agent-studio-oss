import type { Page } from 'playwright'
import type { ManagedAgentInstance } from '../../src/shared/managed-agent-types'
import type { NativeChatQueueItem } from '../../src/shared/native-chat-message-queue'

/** First-turn readiness uses the managed native queue, never manufactured transcripts. */
export async function initializeBusinessSessions(
  page: Pick<Page, 'evaluate'>,
  agents: ManagedAgentInstance[]
) {
  const evidence: { agentId: string; item: NativeChatQueueItem }[] = []
  for (const agent of agents) {
    const sessionId = agent.providerSession?.id
    if (!sessionId) {
      throw new Error(`Stable test Agent has no session: ${agent.id}`)
    }
    const input = {
      agent: agent.system,
      sessionId,
      options: {
        managedAgentId: agent.id,
        cwd: agent.workspacePath,
        ...(agent.system === 'hermes'
          ? { transcriptPath: agent.providerSession?.transcriptPath }
          : {})
      }
    }
    const sent = await page.evaluate(
      ({ agent, sessionId, options }) =>
        window.api.nativeChat.send(
          agent,
          sessionId,
          'Reply with the single word READY. Do not call tools or modify files.',
          options
        ),
      input
    )
    if (!sent.ok || !sent.queueItemId) {
      throw new Error(`Native readiness send failed: ${JSON.stringify(sent)}`)
    }
    const deadline = Date.now() + 180_000
    let completed: NativeChatQueueItem | undefined
    while (Date.now() < deadline) {
      const queue = await page.evaluate(
        ({ agent, sessionId, options }) =>
          window.api.nativeChat.getQueue(agent, sessionId, options),
        input
      )
      const item = queue.items.find((item) => item.id === sent.queueItemId)
      if (item?.status === 'completed') {
        completed = item
        break
      }
      if (item && ['failed', 'cancelled', 'interrupted', 'unknown'].includes(item.status)) {
        throw new Error(`Native readiness failed: ${JSON.stringify(item)}`)
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    if (!completed) {
      throw new Error(`Native readiness timed out: ${agent.id}`)
    }
    evidence.push({ agentId: agent.id, item: completed })
  }
  return evidence
}
