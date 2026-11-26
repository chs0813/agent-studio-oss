import {
  DirectMessageDeliveryReads,
  settleEndedDirectMessage
} from './studio-direct-message-delivery'
import {
  clearDirectMessageLimit,
  directMessageNeedsLimitApproval
} from './studio-direct-message-limit'
import type {
  DirectMessageCaller,
  StudioDirectMessageDependencies
} from './studio-direct-message-types'
export type { DirectMessageCaller } from './studio-direct-message-types'
import { retryUnsentDirectMessage } from './studio-direct-message-retry'
import { isDeepStrictEqual } from 'node:util'
import { STUDIO_DM_REQUEST_INSTRUCTION } from '../../shared/studio-direct-message'
import { nativeChatQueueErrorCode } from '../native-chat/native-chat-message-queue-identity'
import { directMessageSummary } from './studio-direct-message-summary'
import {
  expireDirectMessage,
  forwardDirectMessageReply,
  sendDirectMessageNotice
} from './studio-direct-message-reply'
import { createHash } from 'node:crypto'
import { DirectMessageFollowUps } from './studio-direct-message-follow-up'
import type { StudioDirectMessage } from '../../shared/studio-direct-message'

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const requestKey = (id: string) => `studio-dm:${id}:request`

/** One automatic reply per explicit request; reply-triggered turns never enter this ledger. */
export class StudioDirectMessages {
  private readonly now: () => Date
  private readonly removers: (() => void)[]
  private readonly inflight = new Map<string, Promise<void>>()
  private readonly deliveries = new DirectMessageDeliveryReads(
    (item, dmId) => this.deps.host.delivery(item, dmId),
    () => this.now().getTime()
  )
  private readonly followUps = new DirectMessageFollowUps({
    get: (dmId) => this.deps.store.get(dmId) ?? undefined,
    host: { send: (...args) => this.deps.host.send(...args) },
    isClosed: () => this.closed
  })
  private dirty = false
  private scheduled = false
  private closed = false

  constructor(private readonly deps: StudioDirectMessageDependencies) {
    this.now = deps.now ?? (() => new Date())
    this.removers = [
      deps.host.subscribe(() => this.schedule()),
      deps.subscribeApprovals(() => this.schedule())
    ]
    if (deps.subscribeSessionEvents) {
      this.removers.push(deps.subscribeSessionEvents((event) => this.followUps.observe(event)))
    }
    if (deps.subscribeTick) {
      this.removers.push(deps.subscribeTick(() => this.schedule()))
    }
    this.schedule()
  }

  capability = (id: string) => this.deps.host.capability(id)

  list = () => this.deps.store.listActive().map(directMessageSummary)

  subscribe = (listener: () => void) => this.deps.store.subscribe(listener)

  async send(caller: DirectMessageCaller, target: string, text: string) {
    if (
      this.closed ||
      !caller.isCurrent() ||
      caller.binding.managedAgentId !== caller.agentId ||
      caller.binding.agent !== this.deps.host.agent(caller.agentId).system ||
      !caller.turnId
    ) {
      throw new Error('studio_dm_caller_denied')
    }
    const identity = [caller.agentId, target, caller.binding.sessionId, caller.turnId, text]
    const dmId = `dm-${digest(identity)}`
    let row = this.deps.store.get(dmId)
    if (!row) {
      const at = this.now().toISOString()
      const needsApproval = directMessageNeedsLimitApproval(
        this.deps,
        caller.agentId,
        target,
        this.now()
      )
      row = this.deps.store.put({
        dmId,
        fromAgentId: caller.agentId,
        toAgentId: target,
        fromName: this.deps.host.agent(caller.agentId).displayName,
        toName: this.deps.host.agent(target).displayName,
        callerBinding: caller.binding,
        callerTurnId: caller.turnId,
        roomId: caller.currentRoomId,
        fromBinding: caller.currentRoomId ? null : caller.binding,
        toBinding: null,
        text,
        status: 'queued',
        requestItemId: null,
        replyItemId: null,
        noticeItemId: null,
        responseText: null,
        approval: null,
        errorCode: needsApproval ? 'studio_dm_limit_approval' : null,
        createdAt: at,
        updatedAt: at
      })
    }
    await this.process(dmId)
    row = this.deps.store.get(dmId) ?? row
    return {
      dmId,
      status: row.status,
      target,
      mode: 'thread' as const,
      ...(row.approval ? { approval: row.approval } : {}),
      ...(row.errorCode ? { reason: row.errorCode } : {}),
      ...(caller.currentRoomId ? { replyDestination: 'private_chat' } : {})
    }
  }

  close(): void {
    this.closed = true
    this.deps.host.close()
    for (const remove of this.removers) {
      remove()
    }
  }

  private schedule(): void {
    if (this.closed) {
      return
    }
    this.dirty = true
    if (this.scheduled) {
      return
    }
    this.scheduled = true
    queueMicrotask(() => void this.drain())
  }

  private async drain(): Promise<void> {
    try {
      while (this.dirty && !this.closed) {
        this.dirty = false
        for (const row of this.deps.store.listActive()) {
          if (this.closed) {
            break
          }
          await this.process(row.dmId)
        }
      }
    } catch {
      console.error('[studio-dm] reconciliation unavailable')
    } finally {
      this.scheduled = false
    }
  }

  private process(dmId: string): Promise<void> {
    const existing = this.inflight.get(dmId)
    if (existing) {
      return existing
    }
    const operation = Promise.resolve()
      .then(async () => {
        const row = this.deps.store.get(dmId)
        if (!row || this.closed) {
          return
        }
        try {
          await this.advance(row)
        } catch (error) {
          if (!this.closed) {
            const current = this.deps.store.get(dmId) ?? row
            if (current.status === 'no_reply') {
              return
            }
            const failed = this.update(current, {
              status: current.requestItemId ? 'unknown' : 'failed',
              errorCode: nativeChatQueueErrorCode(error)
            })
            try {
              await this.notice(failed)
            } catch {
              /* Original delivery and notice stay inspectable for recovery. */
            }
          }
        }
      })
      .finally(() => {
        this.inflight.delete(dmId)
      })
    this.inflight.set(dmId, operation)
    return operation
  }

  private update(row: StudioDirectMessage, patch: Partial<StudioDirectMessage>) {
    if (this.closed) {
      return row
    }
    if (isDeepStrictEqual({ ...row, ...patch }, row)) {
      return row
    }
    const saved = this.deps.store.put({
      ...row,
      ...patch,
      updatedAt: this.now().toISOString()
    })
    this.deps.recordTaskStatus?.(saved)
    return saved
  }

  private async advance(row: StudioDirectMessage): Promise<void> {
    const { host } = this.deps
    if (
      await expireDirectMessage(row, this.now().getTime(), {
        host,
        update: this.update.bind(this),
        isClosed: () => this.closed
      })
    ) {
      return
    }
    const cleared = clearDirectMessageLimit(row, this.deps, this.update.bind(this))
    if (!cleared) {
      return
    }
    row = cleared
    let item = host.attempt(row.toAgentId, requestKey(row.dmId))
    if (!item) {
      if (row.status === 'failed' || row.status === 'unknown') {
        return
      }
      const fromBinding = row.fromBinding ?? (await host.privateBinding(row.fromAgentId))
      const toBinding = row.toBinding ?? (await host.privateBinding(row.toAgentId))
      if (this.closed) {
        return
      }
      row = this.update(row, { fromBinding, toBinding })
      item = await host.send(
        toBinding,
        `【私信｜来自 ${row.fromName}（${fromBinding.agent}）｜${row.dmId}】\n${row.text}\n${STUDIO_DM_REQUEST_INSTRUCTION}`,
        requestKey(row.dmId),
        {
          kind: 'agent_direct',
          fromAgentId: row.fromAgentId,
          fromName: row.fromName,
          dmId: row.dmId,
          direction: 'request'
        }
      )
    }
    row = this.update(row, { requestItemId: item.id, toBinding: item.binding })
    if (
      await retryUnsentDirectMessage(row, item, {
        host,
        update: this.update.bind(this),
        now: this.now().getTime()
      })
    ) {
      return
    }
    const settled = await settleEndedDirectMessage(row, item, {
      reads: this.deliveries,
      update: this.update.bind(this),
      notice: (ended) => this.notice(ended),
      release: (ended) => host.release(ended)
    })
    if (settled) {
      return
    }
    if (item.status !== 'completed') {
      this.update(row, {
        status: item.status === 'queued' ? 'queued' : 'delivered',
        errorCode: null
      })
      return
    }
    if (item.merge) {
      // Answered by the same turn as the sender's earlier message; that reply covers both.
      this.update(row, {
        status: 'no_reply',
        responseText: '（已并入同一发送者上一条私信的同一轮回复）',
        errorCode: null
      })
      return
    }
    if (item.turnId) {
      this.followUps.noteRequestTurn(item.turnId, row.dmId)
    }
    await forwardDirectMessageReply(row, item, {
      host,
      update: this.update.bind(this),
      isClosed: () => this.closed
    })
  }

  private notice(row: StudioDirectMessage): Promise<void> {
    if (this.deps.recordTaskStatus?.(row)) {
      return Promise.resolve()
    }
    return sendDirectMessageNotice(row, {
      host: this.deps.host,
      update: this.update.bind(this),
      isClosed: () => this.closed
    })
  }
}
