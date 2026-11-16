import {
  prepareStudioApprovalRecord,
  type StudioApprovalPreparation
} from './studio-approval-policy-preparation'
import {
  forwardStudioApproval,
  studioApprovalForwardKey as forwardKey
} from './studio-approval-forward'
import { approvalRequestForAttention } from './studio-approval-attention'
import { createHash } from 'node:crypto'
import type { StudioApprovalEntry } from '../../shared/studio-approval'
import type { StudioApprovalRecord, StudioApprovalKind } from '../../shared/studio-approval-policy'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { StudioApprovalQueue } from './studio-approval-queue'
import {
  resolveApprovalRoute,
  escalateApprovalRoute,
  withDefaultApprovalDeadline
} from './studio-approval-policy'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import type { StudioApprovalDigest } from './studio-approval-digest'

const hash = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 32)

/** Routing metadata lives in the original Room events; pending attention and decisions stay there. */
export class StudioApprovalPolicyOwner {
  hasConfigured(kind: StudioApprovalKind): boolean {
    const policy = this.deps.organization().approvalPolicy
    return (
      !!policy &&
      (!!policy.global[kind] || Object.values(policy.byRole ?? {}).some((rules) => !!rules[kind]))
    )
  }
  constructor(
    private readonly deps: {
      repository: RoomV2Repository
      organization: StudioOrganizationReader
      now?: () => Date
      digest?: StudioApprovalDigest
      forwardToPrivate: (
        agentId: string,
        text: string,
        key: string,
        requesterId: string,
        isCurrent: () => boolean
      ) => Promise<Pick<NativeChatQueueItem, 'status'> | void>
      forwardAttempt?: (agentId: string, key: string) => Pick<NativeChatQueueItem, 'status'> | null
      cancelForward?: (agentId: string, key: string) => void
    }
  ) {}

  readOrganization() {
    return this.deps.organization()
  }
  prepare(input: StudioApprovalPreparation): StudioApprovalRecord {
    return prepareStudioApprovalRecord(this.deps, input)
  }

  latest(request: RoomV2Event): StudioApprovalRecord | undefined {
    const record =
      this.deps.repository.latestApprovalRoute(request)?.approvalRecord ?? request.approvalRecord
    return record
      ? { ...record, route: withDefaultApprovalDeadline(record.route, request.createdAt) }
      : undefined
  }

  canDecide(record: StudioApprovalRecord, agentId: string): boolean {
    if (
      record.route.mode !== 'superior' ||
      record.route.approverId !== agentId ||
      agentId === record.requesterId
    ) {
      return false
    }
    const organization = this.deps.organization()
    const at = (this.deps.now?.() ?? new Date()).toISOString()
    if (
      escalateApprovalRoute(record.route, {
        at,
        organization,
        requesterId: record.requesterId,
        projectId: record.projectId,
        superiorUsage: (id) => this.deps.repository.superiorApprovalUsage(id, at)
      }) !== record.route
    ) {
      return false
    }
    const excluded = record.route.escalations.flatMap((entry) => (entry.from ? [entry.from] : []))
    const current = resolveApprovalRoute({
      kind: record.kind,
      requesterId: record.requesterId,
      projectId: record.projectId,
      at: (this.deps.now?.() ?? new Date()).toISOString(),
      organization,
      policy: {
        schemaVersion: 1,
        global: {
          [record.kind]: {
            mode: 'superior',
            ...(record.route.rule?.approver ? { approver: record.route.rule.approver } : {})
          }
        }
      },
      legacy: { mode: 'superior' },
      participantIds: excluded
    })
    return current.approverId === agentId
  }

  forward(
    request: RoomV2Event,
    entry: Pick<StudioApprovalEntry, 'roomId' | 'attentionId'>,
    record: StudioApprovalRecord
  ): void {
    forwardStudioApproval(this.deps, this, request, entry, record)
  }

  releaseForward(request: RoomV2Event, record = this.latest(request)): void {
    if (record?.route.mode === 'superior' && record.route.approverId) {
      try {
        this.deps.cancelForward?.(record.route.approverId, forwardKey(request, record))
      } catch {
        console.warn('studio_approval_forward_release_unavailable')
      }
    }
  }

  private recordRoute(
    request: RoomV2Event,
    entry: Pick<StudioApprovalEntry, 'roomId' | 'attentionId'>,
    record: StudioApprovalRecord,
    route: StudioApprovalRecord['route'],
    at: string,
    byAgentId?: string
  ): boolean {
    const id = `studio-approval-route-${hash(`${request.id}:${route.escalations.length}`)}`
    const next = { ...record, route }
    const { replayed } = this.deps.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId: entry.roomId,
      type: 'approval',
      actor: byAgentId
        ? { kind: 'agent', id: byAgentId }
        : { kind: 'system', id: 'studio:approval-timeout' },
      correlationId: request.correlationId,
      causationId: request.id,
      approvalRecord: {
        ...next,
        decision: 'escalate',
        decidedBy: byAgentId ? `agent:${byAgentId}` : 'system:timeout'
      },
      body: route.approverId
        ? '审批已上交上级'
        : route.conditionsHit.includes('superior_delivery_failed')
          ? '审批已转用户处理：原审批人的消息投递失败'
          : '审批已转用户处理',
      createdAt: at
    })
    if (replayed) {
      return false
    }
    this.releaseForward(request, record)
    this.deps.repository.runtimeEvents?.append({
      kind: 'approval',
      objectId: entry.attentionId,
      roomId: entry.roomId,
      agentId: record.requesterId,
      at,
      state: 'escalated',
      level: 'info'
    })
    return true
  }

  escalate(
    request: RoomV2Event,
    entry: Pick<StudioApprovalEntry, 'roomId' | 'attentionId'>,
    action: 'superior' | 'operator' = 'superior'
  ): void {
    const record = this.latest(request)
    if (!record || record.route.mode !== 'superior' || !record.route.approverId) {
      throw new Error('studio_approval_escalation_unavailable')
    }
    const at = (this.deps.now?.() ?? new Date()).toISOString()
    const next = escalateApprovalRoute(
      {
        ...record.route,
        expiresAt: at,
        rule: {
          ...(record.route.rule ?? { mode: record.route.mode }),
          timeout: { minutes: record.route.rule?.timeout?.minutes ?? 30, action }
        }
      },
      {
        at,
        organization: this.deps.organization(),
        requesterId: record.requesterId,
        projectId: record.projectId,
        superiorUsage: (id) => this.deps.repository.superiorApprovalUsage(id, at)
      }
    )
    const route = {
      ...next,
      ...(action === 'operator'
        ? {
            conditionsHit: [...record.route.conditionsHit.slice(0, 39), 'superior_delivery_failed']
          }
        : {}),
      rule: record.route.rule,
      expiresAt: record.route.rule?.timeout ? next.expiresAt : undefined
    }
    if (this.recordRoute(request, entry, record, route, at, record.route.approverId)) {
      this.forward(request, entry, { ...record, route })
    }
  }

  refresh(
    request: RoomV2Event,
    entry: Pick<StudioApprovalEntry, 'roomId' | 'attentionId'>
  ): StudioApprovalRecord | undefined {
    const record = this.latest(request)
    if (!record) {
      return undefined
    }
    const reviewer = record.route.approverId
    const key = forwardKey(request, record)
    const attempt =
      reviewer && record.route.mode === 'superior'
        ? this.deps.forwardAttempt?.(reviewer, key)
        : null
    if (attempt && ['failed', 'cancelled', 'interrupted'].includes(attempt.status)) {
      this.escalate(request, entry, 'operator')
      return this.latest(request)
    }
    const at = (this.deps.now?.() ?? new Date()).toISOString()
    const route = escalateApprovalRoute(record.route, {
      at,
      organization: this.deps.organization(),
      requesterId: record.requesterId,
      projectId: record.projectId,
      superiorUsage: (id) => this.deps.repository.superiorApprovalUsage(id, at)
    })
    if (route !== record.route) {
      if (this.recordRoute(request, entry, record, route, at)) {
        this.forward(request, entry, { ...record, route })
      }
      return this.latest(request)
    }
    return record
  }

  reconcile(queue: StudioApprovalQueue): void {
    this.deps.digest?.reconcile()
    for (const entry of queue.list()) {
      const attention = this.deps.repository.getAttentionItem(entry.roomId, entry.attentionId)
      const request = attention
        ? approvalRequestForAttention(this.deps.repository, attention)
        : null
      if (!request) {
        continue
      }
      const before = this.latest(request)
      const record = this.refresh(request, entry)
      if (!record) {
        continue
      }
      if (record.route.mode === 'forbidden' && before?.route.mode !== 'forbidden') {
        queue.decide(
          {
            roomId: entry.roomId,
            attentionId: entry.attentionId,
            decision: 'decline',
            note: '申请超时，按提交时策略拒绝'
          },
          undefined,
          true
        )
      } else if (record.route.mode === 'auto' || record.route.mode === 'forbidden') {
        queue.applyPolicyDecision(entry.roomId, entry.attentionId)
      }
    }
  }
}
