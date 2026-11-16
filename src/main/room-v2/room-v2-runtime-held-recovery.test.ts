import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { agentActionProvider } from './room-v2-agent-actions.fixture'
import { deliveryRecord, wakeRequest } from './room-v2-native-delivery-records'
import { RoomV2Runtime } from './room-v2-runtime'

it.each([false, true])(
  'restores all persisted holds from Runtime startup (expired=%s) exactly once',
  async (expired) => {
    const directory = mkdtempSync(join(tmpdir(), 'room-runtime-held-'))
    const kernelPath = join(directory, 'kernel.sqlite')
    let kernel = new CollaborationKernelRepository(kernelPath)
    const provider = agentActionProvider('hermes', 'a')
    const construct = () =>
      new RoomV2Runtime(directory, { messages: [], agents: [] }, kernel, {
        adapters: new Map([['hermes', provider.adapter]]),
        coordinator: new CollaborationWakeCoordinator(kernel),
        resolveContext: () => ({
          provider: 'hermes',
          agentInstanceId: null,
          model: null,
          cwd: directory,
          ownerRef: `native-owner:v1:${'a'.repeat(64)}`
        })
      })
    let runtime = new RoomV2Runtime(directory, { messages: [], agents: [] })
    try {
      const now = new Date().toISOString()
      const heldAt = new Date(Date.now() - (expired ? 25 * 60 * 60_000 : 60_000)).toISOString()
      runtime.repository.createRoom({
        schemaVersion: 2,
        id: 'room-a',
        idempotencyKey: 'room-a',
        kind: 'group',
        title: 'Restart room',
        status: 'active',
        defaultPolicy: 'mention_only',
        createdBy: { kind: 'operator', id: 'owner' },
        createdAt: now,
        updatedAt: now
      })
      runtime.repository.putMember({
        schemaVersion: 2,
        roomId: 'room-a',
        agentId: 'a',
        role: 'member',
        status: 'active',
        joinedAt: now
      })
      const events = ['first', 'second', 'third'].map(
        (id) =>
          runtime.repository.appendEvent({
            schemaVersion: 2,
            id,
            idempotencyKey: id,
            roomId: 'room-a',
            type: 'message',
            actor: { kind: 'operator', id: 'owner' },
            subjectAgentId: 'a',
            body: `${id} held body`,
            correlationId: id,
            createdAt: heldAt
          }).event
      )
      const originals = events.map((event) =>
        runtime.repository.putDelivery({
          ...deliveryRecord(event, wakeRequest(event), 'held', heldAt, 'room_target_busy'),
          executionState: 'not_started'
        })
      )
      const later = runtime.repository.appendEvent({
        schemaVersion: 2,
        id: 'later',
        idempotencyKey: 'later',
        roomId: 'room-a',
        type: 'message',
        actor: { kind: 'operator', id: 'owner' },
        subjectAgentId: 'a',
        body: 'already completed',
        correlationId: 'later',
        createdAt: now
      }).event
      runtime.repository.putDelivery(deliveryRecord(later, wakeRequest(later), 'completed', now))
      expect(runtime.repository.listLatestMemberDeliveries('room-a')[0].status).toBe('completed')
      await runtime.close()

      // Exercise the production constructor; never call restoreBusyHeld or the queue directly.
      runtime = construct()
      expect(runtime.getStatus().ready).toBe(true)
      await vi.waitFor(() => {
        for (const original of originals) {
          expect(runtime.repository.getDeliveryById(original.id)?.status).toBe(
            expired ? 'cancelled' : 'completed'
          )
        }
      })
      expect(provider.adapter.send).toHaveBeenCalledTimes(expired ? 0 : 1)
      if (expired) {
        const notice = runtime.repository
          .listEvents('room-a')
          .events.find((event) => event.body?.startsWith('以下挂起消息'))!
        for (const event of events) {
          expect(notice.body).toContain(event.id)
        }
      } else {
        const text = provider.adapter.send.mock.calls[0]![1]
        for (const event of events) {
          expect(text).toContain(event.body)
        }
      }

      runtime.automationTicks.pulse(Date.now() + 60_000)
      await runtime.close()
      kernel.close()
      kernel = new CollaborationKernelRepository(kernelPath)
      runtime = construct()
      runtime.automationTicks.pulse(Date.now() + 120_000)
      await runtime.close()
      expect(provider.adapter.send).toHaveBeenCalledTimes(expired ? 0 : 1)
      runtime = new RoomV2Runtime(directory, { messages: [], agents: [] })
      expect(runtime.repository.listHeldDeliveries()).toEqual([])
      if (expired) {
        expect(
          runtime.repository
            .listEvents('room-a')
            .events.filter((event) => event.body?.startsWith('以下挂起消息'))
        ).toHaveLength(1)
      }
    } finally {
      await runtime.close()
      kernel.close()
      rmSync(directory, { recursive: true, force: true })
    }
  }
)
