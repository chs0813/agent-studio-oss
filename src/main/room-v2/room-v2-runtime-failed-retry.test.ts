import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { CollaborationWakeCoordinator } from '../collaboration-kernel/collaboration-wake-coordinator'
import { agentActionProvider } from './room-v2-agent-actions.fixture'
import { RoomV2Runtime } from './room-v2-runtime'
import { room, member } from '../studio-tickets/studio-ticket.fixture'

it.each([false, true])(
  'retries definite unsent failures 1/5/15m across restart without new messages (exhaust=%s)',
  async (exhaust) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-07T00:00:00Z'))
    const folder = mkdtempSync(join(tmpdir(), 'room-failure-retry-'))
    const kernel = new CollaborationKernelRepository(':memory:')
    const provider = agentActionProvider('hermes', 'a')
    const construct = () =>
      new RoomV2Runtime(folder, { messages: [], agents: [] }, kernel, {
        adapters: new Map([['hermes', provider.adapter]]),
        coordinator: new CollaborationWakeCoordinator(kernel),
        resolveContext: () => ({
          provider: 'hermes',
          agentInstanceId: null,
          model: null,
          cwd: folder,
          ownerRef: `native-owner:v1:${'a'.repeat(64)}`
        })
      })
    let runtime = construct()
    try {
      runtime.repository.createRoom(room('room'))
      runtime.repository.putMember(member('room', 'a'))
      const message = (id: string) =>
        runtime.repository.appendEvent({
          schemaVersion: 2,
          id,
          idempotencyKey: id,
          roomId: 'room',
          type: 'message',
          actor: { kind: 'operator', id: 'user' },
          subjectAgentId: 'a',
          correlationId: id,
          body: id,
          createdAt: new Date().toISOString()
        }).event
      await runtime.deliver(message('seed'))
      const original = message('work')
      if (exhaust) {
        provider.adapter.resume.mockRejectedValue(new Error('room_native_open_failed'))
      } else {
        for (let n = 0; n < 3; n++) {
          provider.adapter.resume.mockRejectedValueOnce(new Error('room_native_open_failed'))
        }
      }
      await runtime.deliver(original)
      expect(runtime.repository.listDeliveries(original.id)[0]).toMatchObject({
        status: 'failed',
        executionState: 'not_started'
      })
      const latestAttempt = () => {
        const rows = runtime.repository.listDeliveries(original.id)
        return rows.find((row) => !rows.some((next) => next.previousAttemptId === row.attemptId))!
      }
      const resumes = provider.adapter.resume.mock.calls.length
      await runtime.close()
      runtime = construct()
      await new Promise(setImmediate)
      runtime.automationTicks.pulse(Date.now())
      await new Promise(setImmediate)
      for (const [index, delay] of [60_000, 300_000, 900_000].entries()) {
        const latest = latestAttempt()
        const failedAt = Date.parse(latest.updatedAt)
        vi.setSystemTime(failedAt + delay - 30_000)
        runtime.automationTicks.pulse(Date.now())
        await new Promise(setImmediate)
        expect(provider.adapter.resume).toHaveBeenCalledTimes(resumes + index)
        // Inspection has a one-minute cadence; the deadline is relative to the actual failure.
        vi.setSystemTime(failedAt + delay + 60_000)
        runtime.automationTicks.pulse(Date.now())
        await vi.waitFor(() => {
          expect(provider.adapter.resume).toHaveBeenCalledTimes(resumes + index + 1)
          expect(latestAttempt().status).toBe(index === 2 && !exhaust ? 'completed' : 'failed')
        })
      }
      expect(runtime.repository.listDeliveries(original.id)).toHaveLength(4)
      vi.setSystemTime(Date.now() + 60 * 60_000)
      runtime.automationTicks.pulse(Date.now())
      await runtime.close()
      expect(provider.adapter.resume).toHaveBeenCalledTimes(resumes + 3)
      expect(provider.adapter.send).toHaveBeenCalledTimes(exhaust ? 1 : 2)
      runtime = construct()
      expect(
        runtime.repository.listEvents('room').events.filter((event) => event.id === original.id)
      ).toHaveLength(1)
    } finally {
      await runtime.close()
      kernel.close()
      rmSync(folder, { recursive: true, force: true })
      vi.useRealTimers()
    }
  }
)
