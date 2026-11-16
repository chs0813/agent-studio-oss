import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { ROOM_LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
import type { AutomationInspectionTicks } from '../automations/automation-inspection-ticks'
import type { StudioTicketService } from '../studio-tickets/studio-ticket-service'
import type { RoomV2NativeRuntimeOptions } from './room-v2-runtime-options'
import type { RoomV2Repository } from './room-v2-repository'
import { RoomV2BriefService } from './room-v2-brief-service'
import { generateRoomBriefNative } from './room-v2-brief-native-generation'
import { readNativeSessionOwner } from '../native-session/native-session-owner'
import { roomBriefResponsibleReader } from './room-v2-brief-responsibility'

type Completion = { roomId: string; key: string; completedAt: string }
export class RoomV2BriefAutomation {
  private closed = false
  private active: Promise<void> | null = null
  private readonly unsubscribe?: () => void
  constructor(
    private readonly deps: {
      repository: RoomV2Repository
      completed: () => Completion[]
      generate: (roomId: string, guard: () => void, signal: AbortSignal) => Promise<unknown>
      subscribeTick?: AutomationInspectionTicks['subscribeTick']
    }
  ) {
    this.unsubscribe = deps.subscribeTick?.(
      () => {
        void this.inspect()
      },
      () => 15_000
    )
  }
  private readonly abort = new AbortController()

  inspect(): Promise<void> {
    if (this.closed) {
      return Promise.resolve()
    }
    if (this.active) {
      return this.active
    }
    this.active = this.run()
      .catch(() => {
        console.error('[room-v2] brief inspection failed')
      })
      .finally(() => {
        this.active = null
      })
    return this.active
  }

  private async run(): Promise<void> {
    for (const completion of this.deps.completed()) {
      const policy = this.deps.repository.contextPolicy.read(completion.roomId)
      if (
        this.closed ||
        policy?.confidentiality !== 'non_confidential' ||
        !policy.itemSessions ||
        completion.completedAt < policy.updatedAt
      ) {
        continue
      }
      if (!this.deps.repository.briefs.claimGeneration(completion.roomId, completion.key)) {
        continue
      }
      const guard = (): void => {
        if (this.closed) {
          throw new Error('room_brief_runtime_closed')
        }
        this.deps.repository.contextPolicy.assertItemSessions(completion.roomId)
      }
      try {
        await this.deps.generate(completion.roomId, guard, this.abort.signal)
        this.deps.repository.briefs.finishGeneration(completion.roomId, completion.key, 'completed')
      } catch {
        this.deps.repository.briefs.finishGeneration(completion.roomId, completion.key, 'failed')
      }
    }
  }

  async close(): Promise<void> {
    this.closed = true
    this.unsubscribe?.()
    this.abort.abort()
    await this.active
  }
}

export function startRoomBriefAutomation(
  repository: RoomV2Repository,
  native: RoomV2NativeRuntimeOptions,
  tickets: () => StudioTicketService | null,
  ticks: AutomationInspectionTicks,
  kernel?: Pick<CollaborationKernelRepository, 'listWorkflowReviewContracts'>
): RoomV2BriefAutomation {
  repository.briefs.setResponsibleReader(roomBriefResponsibleReader(native.organization))
  repository.briefs.setReferenceReader((roomId) =>
    (tickets()?.list(roomId) ?? [])
      .filter((ticket) => ticket.status !== 'accepted')
      .slice(0, 3)
      .map((ticket) => ({
        title: ticket.title,
        link: {
          tool: 'room_get_context' as const,
          arguments: { reference: { kind: 'ticket' as const, id: ticket.ticketId } }
        }
      }))
  )
  return new RoomV2BriefAutomation({
    repository,
    subscribeTick: ticks.subscribeTick.bind(ticks),
    completed: () => [
      ...repository.briefs.items.completed(
        new Date(),
        native.workflow?.listWorkflowRuns() ?? [],
        (kernel?.listWorkflowReviewContracts() ?? []).flatMap((contract) =>
          contract.roomId
            ? [
                {
                  roomId: contract.roomId,
                  workflowRunId:
                    contract.workflowBinding?.executionAuthority === 'native_orchestration'
                      ? contract.workflowBinding.nativeRunId
                      : contract.workflowRunId
                }
              ]
            : []
        )
      ),
      ...(tickets()?.list() ?? []).flatMap((ticket) =>
        ticket.status === 'accepted' && ticket.dispatch
          ? [
              {
                roomId: ticket.dispatch.roomId,
                key: `ticket:${ticket.ticketId}:accepted`,
                completedAt: ticket.updatedAt
              }
            ]
          : []
      )
    ],
    generate: async (roomId, guard, signal) => {
      const actor = { kind: 'operator' as const, id: ROOM_LOCAL_OPERATOR_ID }
      repository.briefs.authorize(roomId, actor, true)
      const selected = repository
        .listMembers(roomId)
        .filter((member) => member.status === 'active')
        .map((member) => ({
          agentId: member.agentId,
          context: native.resolveContext(member.agentId)
        }))
        .find(
          (entry) =>
            entry.context?.provider === 'claude' &&
            entry.context.ownerRef &&
            entry.context.sourceSessionId
        )
      if (!selected?.context) {
        throw new Error('room_brief_native_owner_unavailable')
      }
      const context = selected.context
      const source = {
        agent: 'claude' as const,
        sessionId: context.sourceSessionId ?? '',
        managedAgentId: selected.agentId
      }
      const owner = readNativeSessionOwner(native.adapters.get('claude'), source)
      if (!owner) {
        throw new Error('room_brief_native_owner_unavailable')
      }
      const beforeSend = (): void => {
        guard()
        if (JSON.stringify(native.resolveContext(selected.agentId)) !== JSON.stringify(context)) {
          throw new Error('room_brief_native_owner_changed')
        }
      }
      return new RoomV2BriefService(repository, (prompt, authorize) =>
        generateRoomBriefNative(
          selected.agentId,
          prompt,
          () => {
            beforeSend()
            authorize()
          },
          owner,
          signal
        )
      ).draft(roomId, actor)
    }
  })
}
