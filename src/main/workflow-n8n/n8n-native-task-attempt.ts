import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { N8nAgentTaskIdentity } from './n8n-native-agent-task'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'

export function validateN8nNativeTaskAdmission(
  item: NativeChatQueueItem | null,
  key: string,
  managedAgentId: string
): NativeChatQueueItem | null {
  if (
    item &&
    (item.hostKey !== 'local' ||
      item.idempotencyKey !== key ||
      item.binding.managedAgentId !== managedAgentId ||
      !item.binding.sessionId ||
      !item.binding.cwd)
  ) {
    throw new Error('n8n_agent_task_accepted_binding_mismatch')
  }
  return item
}

const boundedId = z.string().trim().min(1).max(200)

export function n8nAgentTaskRequestKey(
  identity: N8nAgentTaskIdentity,
  connectionId: string
): string {
  return `n8n:${createHash('sha256')
    .update(
      JSON.stringify([
        boundedId.parse(connectionId),
        ...(identity.engineConnectionId ? [boundedId.parse(identity.engineConnectionId)] : []),
        identity.executionId,
        identity.nodeId,
        identity.requestId,
        identity.managedAgentId
      ])
    )
    .digest('hex')}`
}
