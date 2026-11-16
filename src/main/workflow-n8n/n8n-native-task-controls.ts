import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { z } from 'zod'
import { N8nAgentTaskIdentitySchema, type N8nNativeAgentTasks } from './n8n-native-agent-task'

type NativeTaskControlOwner = Pick<
  NativeChatMessageQueue,
  'cancelQueued' | 'retryFailed' | 'abortItem'
>

/** Controls the admitted native item; never selects a new session or resolves unknown work. */
export class N8nNativeTaskControls {
  constructor(
    private readonly tasks: N8nNativeAgentTasks,
    private readonly queue: NativeTaskControlOwner
  ) {}

  async cancel(input: unknown) {
    const item = await this.requiredItem(input)
    if (['completed', 'interrupted', 'cancelled'].includes(item.status)) {
      return item
    }
    if (item.status === 'unknown') {
      throw new Error('n8n_agent_task_cancel_unverifiable')
    }
    if (item.status === 'queued' || item.status === 'dispatching' || item.status === 'failed') {
      return this.queue.cancelQueued(item, item.id, 'workflow')
    }
    await this.queue.abortItem(item, item.id)
    return this.requiredItem(input)
  }

  async retry(input: unknown) {
    const { retryMode, itemId, ...identity } = N8nAgentTaskIdentitySchema.extend({
      retryMode: z.literal('new_attempt').optional(),
      itemId: z.string().min(1).max(200).optional()
    }).parse(input)
    if (retryMode === 'new_attempt' && !itemId) {
      throw new Error('n8n_agent_task_retry_item_required')
    }
    const item = await this.tasks.status(identity, itemId)
    if (!item) {
      throw new Error('n8n_agent_task_not_found')
    }
    return this.queue.retryFailed(item, item.id, retryMode)
  }

  private async requiredItem(input: unknown) {
    const item = await this.tasks.status(input)
    if (!item) {
      throw new Error('n8n_agent_task_not_found')
    }
    return item
  }
}
