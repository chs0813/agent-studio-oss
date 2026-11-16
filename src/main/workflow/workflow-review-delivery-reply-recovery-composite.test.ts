import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  WakeReceiptSchema,
  type WakeRequest
} from '../../shared/agent-studio/collaboration-kernel-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { CodexAppServerAdapter } from '../native-session/codex-app-server'
import { CodexToolProtocolPeer } from '../native-session/codex-tool-protocol.fixture'
import { RoomV2Runtime } from '../room-v2/room-v2-runtime'
import { hasDurableRoomReply, reconcileRoomNativeWakes } from '../room-v2/room-v2-restart-recovery'
import { reviewDeliveryHandler } from './workflow-review-delivery-handler'
import { completedFileRound, nativeFixture } from './workflow-review-intent-native.fixture'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import Database from '../sqlite/sync-database'

// Real Room caller + native certification; isolated snapshots distinguish reply durability windows.

const DELIVER_TOOL = 'workflow_review_deliver'
const GRANT = 'grant'
const ROOM = 'room'

const dirs: string[] = []
const teardown: { close(): void | Promise<void> }[] = []
afterEach(async () => {
  for (const item of teardown.splice(0).toReversed()) {
    await item.close()
  }
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function temp(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

function adapterFor(peer: CodexToolProtocolPeer) {
  return new CodexAppServerAdapter({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The protocol fixture implements the streams, events and kill seam consumed by this adapter; it never launches a process.
    spawnProcess: () => peer as never
  })
}

const CHAIN_COORDINATOR = 'coordinator'

// Share the kernel with the native chain; Room itself mints the active caller authorization.
function mountRoom(
  f: { f: { kernel: CollaborationKernelRepository; agents: readonly ManagedAgentInstance[] } },
  directory: string,
  workspace: string,
  adapter: NativeSessionAdapter,
  reviewDelivery: ReturnType<typeof reviewDeliveryHandler>
) {
  const runtime = new RoomV2Runtime(directory, { messages: [], agents: [] }, f.f.kernel, {
    enableAgentTools: true,
    reviewDelivery,
    adapters: new Map([['codex', adapter]]),
    coordinator: new CollaborationWakeCoordinator(f.f.kernel),
    resolveContext: () => ({
      provider: 'codex',
      agentInstanceId: null,
      model: null,
      cwd: workspace,
      ownerRef: `native-owner:v1:${'a'.repeat(64)}`
    })
  })
  teardown.push({ close: () => runtime.close() })
  return runtime
}

function seedRoom(f: { f: { kernel: CollaborationKernelRepository } }, runtime: RoomV2Runtime) {
  const now = new Date().toISOString()
  runtime.repository.createRoom({
    schemaVersion: 2,
    id: ROOM,
    idempotencyKey: ROOM,
    kind: 'group',
    title: ROOM,
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'owner' },
    createdAt: now,
    updatedAt: now
  })
  for (const agentId of [CHAIN_COORDINATOR, 'executor', 'reviewer']) {
    runtime.repository.putMember({
      schemaVersion: 2,
      roomId: ROOM,
      agentId,
      role: 'member',
      status: 'active',
      joinedAt: now
    })
  }
  f.f.kernel.putGrant({
    schemaVersion: 1,
    grantId: 'wake',
    subjectAgentId: CHAIN_COORDINATOR,
    scope: { kind: 'room', id: ROOM },
    actions: ['room.post', 'room.wake'],
    status: 'active',
    issuedBy: 'owner',
    issuedAt: now,
    versionHash: 'v1'
  })
  return runtime.repository.appendEvent({
    schemaVersion: 2,
    id: 'initial',
    idempotencyKey: 'initial',
    correlationId: 'initial',
    roomId: ROOM,
    type: 'message',
    actor: { kind: 'operator', id: 'owner' },
    subjectAgentId: CHAIN_COORDINATOR,
    body: 'Deliver the accepted review.',
    createdAt: now
  }).event
}

function requireDurable(
  fixture: ReturnType<typeof nativeFixture>,
  runtime: RoomV2Runtime,
  request: WakeRequest
) {
  const receipt = fixture.f.kernel.getWakeReceipt(request.wakeId)!
  return hasDurableRoomReply(runtime.repository, request, receipt)
}

function reopenRoom(directory: string, workspace: string) {
  const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
  teardown.push({ close: () => kernel.close() })
  const peer = new CodexToolProtocolPeer()
  const adapter = adapterFor(peer)
  teardown.push({ close: () => adapter.close() })
  const runtime = new RoomV2Runtime(directory, { messages: [], agents: [] }, kernel, {
    enableAgentTools: true,
    adapters: new Map([['codex', adapter]]),
    coordinator: new CollaborationWakeCoordinator(kernel),
    resolveContext: () => ({
      provider: 'codex',
      agentInstanceId: null,
      model: null,
      cwd: workspace,
      ownerRef: `native-owner:v1:${'a'.repeat(64)}`
    })
  })
  teardown.push({ close: () => runtime.close() })
  const providerWork = () => peer.writes.filter((frame) => frame.method === 'turn/start').length
  return { kernel, runtime, providerWork }
}

function recoverySnapshot(directory: string) {
  const snapshot = temp('a04-delivery-recovery-snapshot-')
  for (const name of ['kernel.sqlite', 'room-v2.sqlite']) {
    const db = new Database(join(directory, name), { readonly: true })
    try {
      // SQLite includes committed WAL data; never copy a live database file without its WAL.
      db.prepare('VACUUM INTO ?').run(join(snapshot, name))
    } finally {
      db.close()
    }
  }
  return snapshot
}

async function acceptedContract(fixture: ReturnType<typeof nativeFixture>, runtime: RoomV2Runtime) {
  const coordinator = runtime.reviewParticipant(ROOM, CHAIN_COORDINATOR)
  const intent = { ...fixture.f.intent, coordinator }
  await completedFileRound(fixture, {
    intent,
    call: {
      request: {
        contractId: intent.contractId,
        round: 0,
        grantId: GRANT,
        idempotencyKey: 'dispatch'
      },
      authorization: {
        roomId: ROOM,
        agentId: CHAIN_COORDINATOR,
        provider: 'codex',
        sessionId: coordinator.sessionId,
        turnId: 'turn',
        callId: 'call',
        wakeId: 'wake',
        eventId: 'event',
        membershipEpoch: coordinator.roomBinding!.membershipEpoch,
        capabilityEpoch: coordinator.roomBinding!.capabilityEpoch,
        claimId: coordinator.roomBinding!.claimId,
        ownerRef: coordinator.roomBinding!.ownerRef,
        grantId: GRANT,
        grantVersion: 'v1'
      },
      assertCurrent: () => {}
    }
  })
  return fixture.dispatcher.promote(intent.intentId).contract
}

describe('A04 composite: delivery committed but Room reply not durable', () => {
  it.each([false, true])(
    'recovers from delivery committed with reply durable=%s without provider work',
    async (replyDurable) => {
      const directory = temp('a04-delivery-composite-')
      const workspace = temp('a04-delivery-ws-')
      const fixture = nativeFixture(
        undefined,
        join(directory, 'orchestration.sqlite'),
        join(directory, 'kernel.sqlite')
      )
      teardown.push({ close: () => fixture.db.close() })
      teardown.push({ close: () => fixture.f.closeKernel() })
      const peer = new CodexToolProtocolPeer()
      const adapter = adapterFor(peer)
      teardown.push({ close: () => adapter.close() })
      const runtime = mountRoom(
        fixture,
        directory,
        workspace,
        adapter,
        reviewDeliveryHandler(fixture.dispatcher)
      )
      expect(runtime.getStatus().ready).toBe(true)
      const wake = seedRoom(fixture, runtime)
      await runtime.deliver(wake)
      expect(runtime.repository.getConversationBinding(ROOM, CHAIN_COORDINATOR)).toBeTruthy()

      // Main accepts a real review round first: dispatch round 0 through the native chain, then
      // promote the completed evidence, so the delivery's certification has real evidence to verify.
      const accepted = await acceptedContract(fixture, runtime)
      expect(accepted.status).toBe('accepted')
      expect(accepted.acceptedArtifact?.sha256).toMatch(/^sha256:[a-f0-9]{64}$/)
      expect(accepted.acceptedArtifactAuthority).toBeTruthy()
      const nativeSends = fixture.provider.sends.length
      const providerTurns = () =>
        peer.writes.filter((frame) => frame.method === 'turn/start').length
      const turnsBeforeDelivery = providerTurns()

      // The coordinator turn calls the delivery tool: this flips the CONTRACT to delivered through
      // the real handler, the real certification, and the real kernel transition.
      const session = runtime.repository.getConversationBinding(ROOM, CHAIN_COORDINATOR)!.sessionRef
      const result = await peer.call(session, DELIVER_TOOL, {
        contractId: accepted.contractId,
        grantId: GRANT,
        idempotencyKey: 'deliver-1'
      })
      expect(result.success).toBe(true)
      const delivered = fixture.f.kernel.getWorkflowReviewContract(accepted.contractId)!
      expect(delivered.status).toBe('delivered')
      expect(delivered.deliveryRefId).toBeTruthy()

      const repeated = await peer.call(session, DELIVER_TOOL, {
        contractId: accepted.contractId,
        grantId: GRANT,
        idempotencyKey: 'deliver-1'
      })
      expect(repeated.success).toBe(true)
      expect(JSON.parse(repeated.contentItems[0].text).replayed).toBe(true)
      const conflict = await peer.call(session, DELIVER_TOOL, {
        contractId: accepted.contractId,
        grantId: GRANT,
        idempotencyKey: 'deliver-other'
      })
      expect(conflict.success).toBe(false)
      expect(fixture.f.kernel.getWorkflowReviewContract(accepted.contractId)).toEqual(delivered)
      expect(fixture.provider.sends).toHaveLength(nativeSends)
      expect(providerTurns()).toBe(turnsBeforeDelivery)

      // The interrupt: process death in the gap, with NO turn completion at all. The contract write
      // already happened; the reply commit that would normally follow must never be invented.
      // (No peer.complete here: ending the turn would be a *graceful* no-reply, a different path.)
      const request = fixture.f.kernel
        .listReconciliationWakes()
        .find(
          (entry) => entry.correlation.scope.kind === 'room' && entry.completionOwner === 'room_v2'
        )
      expect(request).toBeTruthy()
      expect(requireDurable(fixture, runtime, request!)).toBe(false)

      const replyBody = `REVIEWDELIVERED ${delivered.deliveryRefId} ${accepted.acceptedArtifact!.sha256}`
      if (replyDurable) {
        const recordReceipt = fixture.f.kernel.recordWakeReceipt.bind(fixture.f.kernel)
        const fault = vi
          .spyOn(fixture.f.kernel, 'recordWakeReceipt')
          .mockImplementation((receipt) => {
            if (WakeReceiptSchema.parse(receipt).state === 'completed') {
              throw new Error('simulated_kernel_completion_write_lost')
            }
            return recordReceipt(receipt)
          })
        peer.complete(session, replyBody)
        await vi.waitFor(() => expect(requireDurable(fixture, runtime, request!)).toBe(true))
        fault.mockRestore()
      }
      expect(fixture.f.kernel.getWakeReceipt(request!.wakeId)?.state).not.toBe('completed')
      const snapshot = recoverySnapshot(directory)
      await runtime.close()
      await adapter.close()
      fixture.f.closeKernel()

      // Restart from disk: recovery must record honest unknown, never re-deliver, never re-run a turn.
      const reopened = reopenRoom(snapshot, workspace)
      expect(reopened.runtime.getStatus().ready).toBe(true)
      reconcileRoomNativeWakes(
        reopened.runtime.repository,
        reopened.kernel,
        new Date().toISOString()
      )
      const receipt = reopened.kernel.getWakeReceipt(request!.wakeId)
      expect(receipt?.state).toBe(replyDurable ? 'completed' : 'unknown')
      expect(receipt?.reason).toBe(
        replyDurable ? 'room_durable_reply_recovered' : 'room_native_restart_unconfirmed'
      )
      expect(reopened.providerWork()).toBe(0)
      expect(reopened.kernel.getWorkflowReviewContract(accepted.contractId)).toEqual(delivered)
      const replies = () =>
        reopened.runtime.repository
          .listEvents(ROOM)
          .events.filter((event) => event.actor.kind === 'agent')
      expect(replies()).toHaveLength(replyDurable ? 1 : 0)
      if (replyDurable) {
        expect(replies()[0]).toMatchObject({
          body: replyBody,
          causationId: wake.id,
          correlationId: wake.correlationId
        })
      }
      const attention = reopened.runtime.repository.listAttentionItems(ROOM)
      expect(
        attention.filter((item) => item.status === 'open' && item.category === 'human_required')
      ).toHaveLength(replyDurable ? 0 : 1)
      reconcileRoomNativeWakes(
        reopened.runtime.repository,
        reopened.kernel,
        new Date().toISOString()
      )
      expect(reopened.kernel.getWakeReceipt(request!.wakeId)).toEqual(receipt)
      expect(replies()).toHaveLength(replyDurable ? 1 : 0)
      expect(reopened.runtime.repository.listAttentionItems(ROOM)).toEqual(attention)
      expect(reopened.providerWork()).toBe(0)
    }
  )

  it('records a graceful no-reply turn as its own honest-unknown, distinct from a restart', async () => {
    const directory = temp('a04-delivery-noreply-')
    const workspace = temp('a04-delivery-noreply-ws-')
    const fixture = nativeFixture(
      undefined,
      join(directory, 'orchestration.sqlite'),
      join(directory, 'kernel.sqlite')
    )
    teardown.push({ close: () => fixture.db.close() })
    teardown.push({ close: () => fixture.f.closeKernel() })
    const peer = new CodexToolProtocolPeer()
    const adapter = adapterFor(peer)
    teardown.push({ close: () => adapter.close() })
    const runtime = mountRoom(
      fixture,
      directory,
      workspace,
      adapter,
      reviewDeliveryHandler(fixture.dispatcher)
    )
    const wake = seedRoom(fixture, runtime)
    await runtime.deliver(wake)
    const accepted = await acceptedContract(fixture, runtime)
    const session = runtime.repository.getConversationBinding(ROOM, CHAIN_COORDINATOR)!.sessionRef
    const result = await peer.call(session, DELIVER_TOOL, {
      contractId: accepted.contractId,
      grantId: GRANT,
      idempotencyKey: 'deliver-1'
    })
    expect(result.success).toBe(true)
    expect(fixture.f.kernel.getWorkflowReviewContract(accepted.contractId)?.status).toBe(
      'delivered'
    )
    // A turn that ends with no assistant text is a *different* honest-unknown: the process lived,
    // so the reason names the missing reply, not a restart.
    peer.complete(session, '')
    const request = fixture.f.kernel
      .listReconciliationWakes()
      .find(
        (entry) => entry.correlation.scope.kind === 'room' && entry.completionOwner === 'room_v2'
      )
    expect(request).toBeTruthy()
    const receipt = fixture.f.kernel.getWakeReceipt(request!.wakeId)
    expect(receipt?.state).toBe('unknown')
    expect(receipt?.reason).toBe('room_native_reply_missing')
    expect(requireDurable(fixture, runtime, request!)).toBe(false)
  })
})
