import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { StudioDirectMessageOrigin } from '../../shared/studio-direct-message'
import type { NativeChatMessageQueue } from '../native-chat/native-chat-message-queue'
import { admitNativeChatSend } from '../native-chat/native-chat-send-admission'
import { ensureStudioAgentSession } from '../native-session/studio-agent-session-activation'
import type { ManagedAgentSource } from '../startup/studio-orchestration-runtime'
import { managedAgentWorkspaceHost } from '../native-session/managed-agent-workspace-host'
import { directMessageCapability } from './studio-direct-message-capabilities'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { readDirectMessageDelivery } from './studio-direct-message-delivery'
import { isRetiredProviderSession } from '../../shared/managed-agent-retired-sessions'

export class StudioDirectMessageHost {
  private closed = false
  close = () => {
    this.closed = true
  }
  constructor(
    private readonly deps: {
      store: ManagedAgentSource
      queue: Pick<
        NativeChatMessageQueue,
        | 'findManagedRequest'
        | 'enqueueManagedRequest'
        | 'findManagedRequestAttempt'
        | 'cancelQueued'
        | 'readFinal'
        | 'subscribeAll'
        | 'retryFailed'
      >
      adapters: ReadonlyMap<string, NativeSessionAdapter>
    }
  ) {}

  agent(id: string) {
    const agent = this.deps.store.getManagedAgentInstances().find((entry) => entry.id === id)
    if (!agent || agent.disabled) {
      throw new Error('studio_dm_agent_unavailable')
    }
    return agent
  }

  capability(id: string) {
    const agent = this.agent(id)
    if (managedAgentWorkspaceHost(agent.workspaceId, this.deps.store) !== 'local') {
      return { supported: false as const, reason: 'studio_dm_remote_host_unavailable' }
    }
    return directMessageCapability(agent.system, this.deps.adapters.get(agent.system))
  }

  async privateBinding(id: string): Promise<NativeSessionBinding> {
    return ensureStudioAgentSession(id, this.deps.store, this.deps.adapters)
  }

  async send(
    binding: NativeSessionBinding,
    text: string,
    key: string,
    origin: StudioDirectMessageOrigin
  ) {
    const id = binding.managedAgentId
    if (!id || this.agent(id).system !== binding.agent || !this.capability(id).supported) {
      throw new Error('studio_dm_binding_unavailable')
    }
    // A reply to a session the Agent has since renewed away from goes to its current session;
    // otherwise the old session runs on as the Agent beside the new one.
    if (isRetiredProviderSession(this.agent(id), binding.sessionId)) {
      binding = await this.privateBinding(id)
    }
    const existing = this.deps.queue.findManagedRequest(id, key)
    if (existing) {
      if (existing.text !== text || JSON.stringify(existing.origin) !== JSON.stringify(origin)) {
        throw new Error('studio_dm_idempotency_conflict')
      }
      return existing
    }
    if (origin.direction === 'notice') {
      return this.deps.queue.enqueueManagedRequest({
        hostKey: 'local',
        binding,
        text,
        idempotencyKey: key,
        preserveText: true,
        origin
      })
    }
    const admitted = await admitNativeChatSend(
      { binding, text, clientRequestId: key },
      {
        adapters: this.deps.adapters,
        store: this.deps.store,
        // The ledger freezes an existing session, including a non-primary caller session.
        frozenTaskBinding: true,
        enqueue: (input) => {
          if (this.closed) {
            throw new Error('studio_dm_owner_closed')
          }
          return this.deps.queue.enqueueManagedRequest({ ...input, preserveText: true, origin })
        }
      }
    )
    if (!admitted.ok) {
      throw new Error(admitted.error)
    }
    const item = this.deps.queue.findManagedRequest(id, key)
    if (!item) {
      throw new Error('studio_dm_admission_unverifiable')
    }
    return item
  }

  attempt(id: string, key: string) {
    return this.deps.queue.findManagedRequestAttempt(id, key)?.item ?? null
  }

  /**
   * Unsent expired requests and definite pre-send failures release their original queue item.
   * A request that began executing stays owned by the native queue until it actually stops.
   */
  release(item: NativeChatQueueItem) {
    if (item.status === 'queued' || (item.status === 'failed' && item.failureKind === 'not_sent')) {
      this.deps.queue.cancelQueued(item, item.id, item.status === 'queued' ? 'workflow' : 'unknown')
    }
  }

  retry(item: NativeChatQueueItem) {
    if (item.status !== 'failed' || item.failureKind !== 'not_sent') {
      throw new Error('studio_dm_retry_execution_unverifiable')
    }
    return this.deps.queue.retryFailed(item, item.id)
  }

  /** Reads the recipient's session history for the request; see readDirectMessageDelivery. */
  delivery(item: NativeChatQueueItem, dmId: string) {
    return readDirectMessageDelivery(this.deps.adapters.get(item.binding.agent), item, dmId)
  }

  async final(item: NativeChatQueueItem) {
    return (await this.deps.queue.readFinal(item)).reply
  }

  subscribe(listener: () => void) {
    return this.deps.queue.subscribeAll(listener)
  }

  subscribeSessionEvents(listener: (event: NativeSessionEvent) => void) {
    const removers = [...new Set(this.deps.adapters.values())].map((adapter) =>
      adapter.onEvent(listener)
    )
    return () => {
      for (const remove of removers) {
        remove()
      }
    }
  }
}
