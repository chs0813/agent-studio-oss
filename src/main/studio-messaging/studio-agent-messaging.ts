import { STUDIO_TOOL_NAMES } from '../../shared/studio-role-permissions'
import type { StudioPermissionContext } from './studio-tool-permissions'
import { studioRoomPermissionReceipt } from './studio-room-permissions'
import { studioToolProject } from './studio-tool-project'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  StudioCreateRoomSchema,
  StudioDirectMessageSchema,
  StudioListRoomsSchema,
  StudioSendMessageSchema
} from '../../shared/studio-agent-messaging'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { RoomV2Event } from '../../shared/room-v2-types'
import type { RoomV2Repository } from '../room-v2/room-v2-repository'
import type { DirectMessageCaller, StudioDirectMessages } from './studio-direct-messages'
import {
  ensureRoomMemberGrant,
  type RoomMemberGrants
} from '../studio-tickets/studio-room-member-grant'

type Rooms = {
  createRoom(input: unknown): { room: { id: string } }
  setMember(input: unknown): unknown
}

type Dependencies = {
  repository: Pick<
    RoomV2Repository,
    'listRooms' | 'getRoom' | 'listMembers' | 'appendEvent' | 'getRoomByIdempotencyKey'
  >
  rooms: () => Rooms
  grants: RoomMemberGrants
  organization: StudioOrganizationReader
  /** Routes the `@name` asks in an Agent's Room message, as for a committed Room reply. */
  route: (message: RoomV2Event) => void
  now?: () => Date
  directMessages?: StudioDirectMessages
  onClose?: () => void
}

/** Who is calling: the Agent, and the Room whose turn it is answering, if any. */
export type StudioMessagingCaller = {
  agentId: string
  currentRoomId: string | null
  permissionContext?: StudioPermissionContext
} & Partial<Pick<DirectMessageCaller, 'binding' | 'turnId' | 'isCurrent'>>

const key = (...parts: unknown[]) =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 40)

export const studioMessagingTools = [
  {
    name: STUDIO_TOOL_NAMES.listRooms,
    description:
      'List the active Rooms you are a member of: id, title, goal and members. Use the id with studio_send_message.',
    inputSchema: z.toJSONSchema(StudioListRoomsSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.createRoom,
    description:
      'Open a new group Room for work you coordinate, with the named Agents (display name or Agent id) and you as members. You may @ its members from then on. Creating the same title with the same members again returns the existing Room.',
    inputSchema: z.toJSONSchema(StudioCreateRoomSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.sendMessage,
    description:
      'Post a message into another Room you are a member of. Write @name in the text to ask those members; their answers come back to you in that Room. In the Room you are answering now, write in your reply instead.',
    inputSchema: z.toJSONSchema(StudioSendMessageSchema)
  },
  {
    name: STUDIO_TOOL_NAMES.directMessage,
    description:
      'Queue a private message to one Agent by name or id. It enters their private chat; one final reply returns to this session (or your private chat when called from a Room). Returns immediately with dmId and status; do not wait or repeatedly poll. Reply-triggered turns do not auto-forward. If the adapter lacks exact session receipts, returns mode room_fallback with the shared Room. Hourly limits require operator approval.',
    inputSchema: z.toJSONSchema(StudioDirectMessageSchema)
  }
]

/**
 * Rooms and messages an Agent opens itself, for every agent system: the same Room events, grants
 * and `@` routing as replies in a Room turn, so the operator sees every exchange in its Room.
 */
export class StudioAgentMessaging {
  private readonly now: () => Date

  constructor(private readonly deps: Dependencies) {
    this.now = deps.now ?? (() => new Date())
  }

  /** Runs a messaging tool, or returns null when the tool is not one. */
  async execute(
    tool: string,
    args: unknown,
    caller: StudioMessagingCaller
  ): Promise<{ success: true; text: string } | null> {
    if (tool === 'studio_list_rooms') {
      StudioListRoomsSchema.parse(args)
      return { success: true, text: JSON.stringify(this.listRooms(caller.agentId)) }
    }
    if (tool === 'studio_create_room') {
      return { success: true, text: JSON.stringify(this.createRoom(caller, args)) }
    }
    if (tool === 'studio_send_message') {
      return { success: true, text: JSON.stringify(this.send(caller, args)) }
    }
    if (tool === 'studio_direct_message') {
      return { success: true, text: JSON.stringify(await this.direct(caller, args)) }
    }
    return null
  }

  listRooms(agentId: string) {
    const names = this.names()
    return this.deps.repository
      .listRooms()
      .filter((room) => room.status === 'active' && this.isMember(room.id, agentId))
      .map((room) => ({
        roomId: room.id,
        title: room.title,
        ...(room.goal ? { goal: room.goal } : {}),
        members: this.activeMembers(room.id).map((id) => names.get(id) ?? id)
      }))
  }

  createRoom(caller: StudioMessagingCaller, input: unknown) {
    const request = StudioCreateRoomSchema.parse(input)
    this.requireOrganizationMember(caller.agentId)
    const members = [
      ...new Set([caller.agentId, ...request.members.map((name) => this.resolve(name))])
    ]
    const roomId = this.open(
      `agent-room-${key(caller.agentId, request.title, [...members].sort())}`,
      {
        title: request.title,
        ...(request.goal ? { goal: request.goal } : {}),
        members
      }
    )
    ensureRoomMemberGrant(this.deps.grants, roomId, caller.agentId)
    return { roomId, title: request.title, members: this.memberNames(members) }
  }

  send(caller: StudioMessagingCaller, input: unknown) {
    const request = StudioSendMessageSchema.parse(input)
    if (request.roomId === caller.currentRoomId) {
      throw new Error('studio_message_current_room: write it in your reply instead')
    }
    return this.post(caller.agentId, request.roomId, request.text, caller.permissionContext)
  }

  async direct(caller: StudioMessagingCaller, input: unknown) {
    const request = StudioDirectMessageSchema.parse(input)
    this.requireOrganizationMember(caller.agentId)
    const target = this.resolve(request.to)
    if (target === caller.agentId) {
      throw new Error('studio_message_self')
    }
    const direct = this.deps.directMessages
    const capability = direct?.capability(target)
    const sender = direct?.capability(caller.agentId)
    if (direct && capability?.supported && sender?.supported) {
      if (!caller.binding || !caller.turnId || !caller.isCurrent) {
        throw new Error('studio_dm_caller_denied')
      }
      return direct.send(
        { ...caller, binding: caller.binding, turnId: caller.turnId, isCurrent: caller.isCurrent },
        target,
        request.text
      )
    }
    const reason =
      capability && !capability.supported
        ? capability.reason
        : sender && !sender.supported
          ? sender.reason
          : 'studio_dm_owner_unavailable'
    return {
      ...this.directRoom(caller.agentId, target, request.text),
      mode: 'room_fallback' as const,
      reason
    }
  }

  close(): void {
    this.deps.directMessages?.close()
    this.deps.onClose?.()
  }

  listDirectMessages = () => this.deps.directMessages?.list() ?? []
  subscribeDirectMessages = (listener: () => void) =>
    this.deps.directMessages?.subscribe(listener) ?? (() => {})

  /** An Agent without a 总管 or department Room still files approvals from its own session. */
  approvalRoom(agentId: string): string {
    const [name] = this.memberNames([agentId])
    const roomId = this.open(`agent-approval-${key(agentId)}`, {
      title: `审批 · ${name}`,
      members: [agentId]
    })
    ensureRoomMemberGrant(this.deps.grants, roomId, agentId)
    return roomId
  }

  /** Exit when every supported adapter has exact session delivery and final receipts. */
  private directRoom(from: string, target: string, text: string) {
    const pair = [from, target].sort()
    const names = this.memberNames(pair)
    const roomId = this.open(`agent-direct-${key(pair)}`, {
      title: `私信 · ${names.join(' ↔ ')}`,
      members: pair
    })
    // Either side may start the next exchange.
    for (const agentId of pair) {
      ensureRoomMemberGrant(this.deps.grants, roomId, agentId)
    }
    const name = this.names().get(target) ?? target
    return this.post(from, roomId, `@${name} ${text}`)
  }

  private post(
    agentId: string,
    roomId: string,
    body: string,
    permissions?: StudioPermissionContext
  ) {
    const permissionReceipt = permissions
      ? studioRoomPermissionReceipt(
          permissions,
          agentId,
          studioToolProject({
            tool: STUDIO_TOOL_NAMES.sendMessage,
            arguments: { roomId, text: body },
            defaultProjectId: permissions?.projectId ?? null,
            organization: this.deps.organization(),
            tickets: []
          })
        )
      : undefined
    const room = this.deps.repository.getRoom(roomId)
    if (room?.status !== 'active' || !this.isMember(roomId, agentId)) {
      throw new Error('studio_message_not_a_member')
    }
    const at = this.now().toISOString()
    const id = `room-agent-post-${key(roomId, agentId, body, at)}`
    const { event } = this.deps.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      roomId,
      type: 'message',
      actor: { kind: 'agent', id: agentId },
      ...(permissionReceipt ? { permissionReceipt } : {}),
      intentHash: `agent-post-intent-${key(id)}`,
      correlationId: id,
      body,
      createdAt: at
    })
    this.deps.route(event)
    return { roomId, title: room.title, messageId: event.id }
  }

  /** The Room under `idempotencyKey`, opened once and then kept to the same members. */
  private open(
    idempotencyKey: string,
    input: { title: string; goal?: string; members: string[] }
  ): string {
    const existing = this.deps.repository.getRoomByIdempotencyKey(idempotencyKey)
    if (existing?.status === 'active') {
      for (const agentId of input.members.filter((id) => !this.isMember(existing.id, id))) {
        this.deps.rooms().setMember({
          roomId: existing.id,
          agentId,
          present: true,
          idempotencyKey: `agent-room-member-${key(existing.id, agentId)}`
        })
      }
      return existing.id
    }
    return this.deps.rooms().createRoom({
      title: input.title,
      ...(input.goal ? { goal: input.goal } : {}),
      defaultPolicy: 'all_answer',
      mode: 'group',
      memberAgentIds: input.members,
      // An archived Room is not revived; a new one replaces it.
      idempotencyKey: existing ? `${idempotencyKey}-${key(existing.id)}` : idempotencyKey
    }).room.id
  }

  private resolve(nameOrId: string): string {
    const wanted = nameOrId.trim().replace(/^@/, '').toLowerCase()
    const agents = this.deps.organization().agents.filter((agent) => !agent.disabled)
    const byId = agents.find((agent) => agent.agentId.toLowerCase() === wanted)
    if (byId) {
      return byId.agentId
    }
    const matches = agents.filter((agent) => agent.displayName.trim().toLowerCase() === wanted)
    if (matches.length === 1) {
      return matches[0]!.agentId
    }
    throw new Error(
      matches.length > 1
        ? `studio_agent_ambiguous: ${nameOrId}; use the Agent id`
        : `studio_agent_not_found: ${nameOrId}; known: ${agents.map((agent) => agent.displayName).join(', ')}`
    )
  }

  private requireOrganizationMember(agentId: string): void {
    if (!this.deps.organization().agents.some((agent) => agent.agentId === agentId)) {
      throw new Error('studio_messaging_not_an_agent')
    }
  }

  private isMember(roomId: string, agentId: string): boolean {
    return this.activeMembers(roomId).includes(agentId)
  }

  private activeMembers(roomId: string): string[] {
    return this.deps.repository
      .listMembers(roomId)
      .filter((member) => member.status === 'active')
      .map((member) => member.agentId)
  }

  private names(): Map<string, string> {
    return new Map(
      this.deps.organization().agents.map((agent) => [agent.agentId, agent.displayName])
    )
  }

  private memberNames(agentIds: readonly string[]): string[] {
    const names = this.names()
    return agentIds.map((id) => names.get(id) ?? id)
  }
}
