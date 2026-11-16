import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { OrganizationTaskPolicy } from '../../shared/studio-organization-task'

import {
  RoomV2GrantIssueRequestSchema,
  RoomV2GrantRevokeRequestSchema,
  type RoomV2GrantPurpose,
  type RoomV2OperatorGrant
} from '../../shared/room-v2-api-types'
import type { GrantEnvelope } from '../../shared/agent-studio/collaboration-kernel-types'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { RoomV2Repository } from './room-v2-repository'
import {
  ROOM_MODE_DEFAULTS,
  roomModeLimits,
  type RoomModeDefaults
} from '../../shared/room-v2-mode-defaults'

import { ROOM_LOCAL_OPERATOR_ID as LOCAL_OPERATOR_ID } from '../../shared/room-v2-types'
type GrantAction = GrantEnvelope['actions'][number]
const ROOM_ACTIONS = ['room.post', 'room.wake'] as const satisfies readonly GrantAction[]
const PLAIN_ROOM_ACTIONS: ReadonlySet<string> = new Set(ROOM_ACTIONS)
/** Required by the review dispatch tool; never granted implicitly to an ordinary Room member. */
const REVIEW_COORDINATION_ACTIONS = [
  'task.dispatch',
  'workflow.advance'
] as const satisfies readonly GrantAction[]

export class RoomV2OperatorGrants {
  constructor(
    private readonly rooms: RoomV2Repository,
    private readonly kernel: CollaborationKernelRepository,
    private readonly now: () => Date = () => new Date(),
    private readonly defaults: () => RoomModeDefaults = () => ROOM_MODE_DEFAULTS
  ) {}

  list(roomId: string): RoomV2OperatorGrant[] {
    this.requireRoom(roomId)
    return this.rooms
      .listMembers(roomId)
      .flatMap((member) => this.kernel.listGrants({ kind: 'room', id: roomId }, member.agentId))
      .map((grant) => this.view(grant))
      .sort((left, right) => right.issuedAt.localeCompare(left.issuedAt))
  }

  issue(input: unknown, policyRenewal?: { renewPerOperatorMessage: true }): RoomV2OperatorGrant {
    const request = RoomV2GrantIssueRequestSchema.parse(input)
    const renewal =
      policyRenewal ?? (request.renewing ? { renewPerOperatorMessage: true as const } : undefined)
    const room = this.requireRoom(request.roomId)
    const member = this.rooms
      .listMembers(request.roomId)
      .find((entry) => entry.agentId === request.agentId)
    if (room.status !== 'active' || member?.status !== 'active') {
      throw new Error('room_operator_grant_member_inactive')
    }
    const grantId = stableId('room-grant', {
      roomId: request.roomId,
      agentId: request.agentId,
      idempotencyKey: request.idempotencyKey
    })
    const purpose = request.purpose ?? 'room'
    const existing = this.kernel.getGrant(grantId)
    if (existing) {
      this.requireReplay(
        existing,
        request.roomId,
        request.agentId,
        request.maxRoundTrips,
        purpose,
        request.organizationTasks
      )
      return this.view(existing)
    }
    // One active operator grant per member keeps the visible budget authoritative.
    this.revokeForMember(request.roomId, request.agentId)
    const issuedAt = this.now().toISOString()
    const identity = {
      grantId,
      subjectAgentId: request.agentId,
      scope: { kind: 'room' as const, id: request.roomId },
      actions: this.actionsForPurpose(purpose),
      issuedBy: LOCAL_OPERATOR_ID,
      issuedAt,
      constraints: {
        maxRoundTrips: request.maxRoundTrips,
        ...renewal,
        ...(request.organizationTasks ? { organizationTasks: request.organizationTasks } : {})
      }
    }
    const grant: GrantEnvelope = {
      schemaVersion: 1,
      ...identity,
      status: 'active',
      versionHash: stableId('room-grant-version', identity)
    }
    return this.view(this.kernel.putGrant(grant).value)
  }

  revoke(input: unknown): RoomV2OperatorGrant {
    const request = RoomV2GrantRevokeRequestSchema.parse(input)
    this.requireRoom(request.roomId)
    const grant = this.kernel.getGrant(request.grantId)
    if (!grant || grant.scope.kind !== 'room' || grant.scope.id !== request.roomId) {
      throw new Error('room_operator_grant_not_found')
    }
    if (grant.status === 'expired') {
      throw new Error('room_operator_grant_expired')
    }
    if (grant.status === 'revoked') {
      return this.view(grant)
    }
    return this.view(this.kernel.putGrant({ ...grant, status: 'revoked' }).value)
  }

  /**
   * A bounded_discussion Room lets every active member ask the others without a per-member
   * grant from the operator. Members that already hold a grant keep it (it may be wider), and
   * leaving that policy revokes the plain Room grants it handed out.
   */
  syncDiscussion(roomId: string, previousPolicy?: string): void {
    const room = this.requireRoom(roomId)
    const discussion = room.status === 'active' && room.defaultPolicy === 'bounded_discussion'
    const limit = roomModeLimits(room, this.defaults()).askLimit
    for (const member of this.rooms.listMembers(roomId)) {
      let active = this.kernel
        .listGrants({ kind: 'room', id: roomId }, member.agentId)
        .filter((grant) => grant.status === 'active')
      if (discussion) {
        // A changed limit in Room settings replaces the plain grants this policy handed out.
        const outdated = active.filter(
          (grant) =>
            grant.constraints?.renewPerOperatorMessage === true &&
            grant.constraints.maxRoundTrips !== limit &&
            grant.actions.every((action) => PLAIN_ROOM_ACTIONS.has(action))
        )
        for (const grant of outdated) {
          this.kernel.putGrant({ ...grant, status: 'revoked' })
        }
        active = active.filter((grant) => !outdated.includes(grant))
      }
      if (discussion && member.status === 'active' && active.length === 0) {
        this.issue(
          {
            roomId,
            agentId: member.agentId,
            maxRoundTrips: limit,
            idempotencyKey: `room-discussion:${this.now().toISOString()}`
          },
          { renewPerOperatorMessage: true }
        )
      } else if (!discussion && previousPolicy === 'bounded_discussion') {
        for (const grant of active) {
          if (grant.actions.every((action) => PLAIN_ROOM_ACTIONS.has(action))) {
            this.kernel.putGrant({ ...grant, status: 'revoked' })
          }
        }
      }
    }
  }

  revokeForMember(roomId: string, agentId: string): void {
    for (const grant of this.kernel.listGrants({ kind: 'room', id: roomId }, agentId)) {
      this.kernel.putGrant({ ...grant, status: 'revoked' })
    }
  }

  private actionsForPurpose(purpose: RoomV2GrantPurpose): GrantAction[] {
    return purpose === 'review_coordination'
      ? [...ROOM_ACTIONS, ...REVIEW_COORDINATION_ACTIONS]
      : [...ROOM_ACTIONS]
  }

  private requireRoom(roomId: string) {
    const room = this.rooms.getRoom(roomId)
    if (!room) {
      throw new Error('room_not_found')
    }
    return room
  }

  private requireReplay(
    grant: GrantEnvelope,
    roomId: string,
    agentId: string,
    maxRoundTrips: number,
    purpose: RoomV2GrantPurpose,
    organizationTasks?: OrganizationTaskPolicy
  ): void {
    // Why the action set, not the purpose, is compared: the purpose is not persisted on the
    // envelope, so the exact actions are the durable statement of what was granted. A replay under
    // a different purpose therefore mismatches here instead of silently reusing the narrower grant.
    const expected = this.actionsForPurpose(purpose)
    if (
      grant.issuedBy !== LOCAL_OPERATOR_ID ||
      grant.scope.kind !== 'room' ||
      grant.scope.id !== roomId ||
      grant.subjectAgentId !== agentId ||
      grant.actions.length !== expected.length ||
      !expected.every((action) => grant.actions.includes(action)) ||
      grant.constraints?.maxRoundTrips !== maxRoundTrips ||
      !isDeepStrictEqual(grant.constraints?.organizationTasks, organizationTasks)
    ) {
      throw new Error('room_operator_grant_idempotency_conflict')
    }
  }

  private view(grant: GrantEnvelope): RoomV2OperatorGrant {
    const maxRoundTrips = grant.constraints?.maxRoundTrips ?? 1
    const used = this.rooms.countAgentRequests(
      grant.scope.id,
      grant.grantId,
      grant.constraints?.renewPerOperatorMessage === true
    )
    return {
      grantId: grant.grantId,
      roomId: grant.scope.id,
      subjectAgentId: grant.subjectAgentId,
      issuedBy: grant.issuedBy,
      issuedAt: grant.issuedAt,
      status: grant.status,
      maxRoundTrips,
      remainingRoundTrips: Math.max(0, maxRoundTrips - used),
      ...(grant.constraints?.renewPerOperatorMessage === true ? { renewing: true } : {}),
      ...(grant.constraints?.organizationTasks
        ? {
            organizationTasks: grant.constraints.organizationTasks,
            ...(grant.constraints.organizationTasks.maxTasks === undefined
              ? {}
              : {
                  remainingTasks: Math.max(
                    0,
                    grant.constraints.organizationTasks.maxTasks -
                      this.kernel.countOrganizationTasks(grant.grantId)
                  )
                })
          }
        : {}),
      actions: [...grant.actions],
      ...(grant.notBefore ? { notBefore: grant.notBefore } : {}),
      ...(grant.expiresAt ? { expiresAt: grant.expiresAt } : {})
    }
  }
}

function stableId(prefix: string, value: unknown): string {
  return `${prefix}:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`
}
