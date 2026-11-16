import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import { CodexAppServerAdapter } from '../native-session/codex-app-server'
import { CodexToolProtocolPeer } from '../native-session/codex-tool-protocol.fixture'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { RoomV2Runtime } from './room-v2-runtime'
import type { RoomWorkflowReviewRoundHandler } from './room-v2-workflow-review-tool'
import type { RoomWorkflowReviewDeliveryHandler } from './room-v2-workflow-review-delivery-tool'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import type { RoomOrganizationTaskOwner } from './room-v2-organization-task-tool'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) {
    await close()
  }
})

/** Members ask each other with `@name`; the fixture's two members answer to these names. */
export const memberNames: Record<string, string> = { a: 'Alpha', b: 'Beta', c: 'Gamma' }
/** A's turn reply that asks B. */
export const mentionQuestion = '@Beta Question for B'

export async function roomToolFixture(
  second?: {
    createAdapter: () => NativeSessionAdapter
    profile?: string
    model?: string
  },
  reviewRound?: RoomWorkflowReviewRoundHandler,
  reviewDelivery?: RoomWorkflowReviewDeliveryHandler,
  organization?: StudioOrganizationReader,
  organizationTasks?: () => RoomOrganizationTaskOwner
) {
  const directory = mkdtempSync(join(tmpdir(), 'room-tool-ingress-'))
  let peer = new CodexToolProtocolPeer()
  let adapter = new CodexAppServerAdapter({ spawnProcess: () => peer as never })
  let secondAdapter = second?.createAdapter()
  let kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
  const construct = () =>
    new RoomV2Runtime(directory, { messages: [], agents: [] }, kernel, {
      enableAgentTools: true,
      reviewRound,
      reviewDelivery,
      organization,
      organizationTasks,
      adapters: new Map<string, NativeSessionAdapter>([
        ['codex', adapter],
        ...(secondAdapter ? [['hermes', secondAdapter] as const] : [])
      ]),
      coordinator: new CollaborationWakeCoordinator(kernel),
      describeAgent: (agentId) => memberNames[agentId] ?? null,
      resolveContext: (agentId) => ({
        provider: agentId === 'b' && second ? 'hermes' : 'codex',
        agentInstanceId: agentId === 'b' ? (second?.profile ?? null) : null,
        model: agentId === 'b' ? (second?.model ?? null) : null,
        cwd: directory,
        ownerRef: `native-owner:v1:${agentId.repeat(64)}`
      })
    })
  let runtime = construct()
  cleanup.push(async () => {
    await runtime.close()
    await adapter.close()
    await secondAdapter?.close()
    kernel.close()
    rmSync(directory, { recursive: true, force: true })
  })
  const now = new Date().toISOString()
  for (const roomId of ['room-a', 'room-private']) {
    runtime.repository.createRoom({
      schemaVersion: 2,
      id: roomId,
      idempotencyKey: roomId,
      kind: 'group',
      title: roomId,
      status: 'active',
      defaultPolicy: 'mention_only',
      createdBy: { kind: 'operator', id: 'owner' },
      createdAt: now,
      updatedAt: now
    })
    for (const agentId of ['a', 'b']) {
      runtime.repository.putMember({
        schemaVersion: 2,
        roomId,
        agentId,
        role: 'member',
        status: 'active',
        joinedAt: now
      })
    }
  }
  kernel.putGrant({
    schemaVersion: 1,
    grantId: 'grant-a',
    subjectAgentId: 'a',
    scope: { kind: 'room', id: 'room-a' },
    actions: ['room.post', 'room.wake'],
    status: 'active',
    issuedBy: 'owner',
    issuedAt: now,
    versionHash: 'v1'
  })
  const operatorEvent = (id: string) =>
    runtime.repository.appendEvent({
      schemaVersion: 2,
      id,
      idempotencyKey: id,
      // The product service marks what the user typed with a room-correlation- id.
      correlationId: `room-correlation-${id}`,
      roomId: 'room-a',
      type: 'message',
      actor: { kind: 'operator', id: 'owner' },
      subjectAgentId: 'a',
      body: 'Ask @Beta',
      createdAt: new Date().toISOString()
    }).event
  await runtime.deliver(operatorEvent('initial'))
  return {
    get runtime() {
      return runtime
    },
    get kernel() {
      return kernel
    },
    get adapter() {
      return adapter
    },
    get peer() {
      return peer
    },
    get secondAdapter() {
      return secondAdapter
    },
    operatorEvent,
    session: (agentId: string) =>
      runtime.repository.getConversationBinding('room-a', agentId)!.sessionRef,
    reopen: async () => {
      await runtime.close()
      await adapter.close()
      await secondAdapter?.close()
      kernel.close()
      peer = new CodexToolProtocolPeer()
      adapter = new CodexAppServerAdapter({ spawnProcess: () => peer as never })
      secondAdapter = second?.createAdapter()
      kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
      runtime = construct()
    }
  }
}
