import { expect, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nativeFixture } from '../../src/main/workflow/workflow-review-intent-native.fixture'
import { RoomV2Repository } from '../../src/main/room-v2/room-v2-repository'
import { reviewDeliveryHandler } from '../../src/main/workflow/workflow-review-delivery-handler'
import { seedReviewCanaryRoom } from './native-workflow-review-canary-room'

// Simulated provider evidence exercises the real dispatch/promotion/delivery writers, never a live-provider gate.
export async function createReviewDeliveryUiFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'review-ui-fixture-'))
  const fixture = nativeFixture(
    undefined,
    join(directory, 'orchestration.sqlite'),
    join(directory, 'kernel-fixture.sqlite'),
    'review-draft.json'
  )
  const rooms = new RoomV2Repository(join(directory, 'rooms.sqlite'))
  try {
    for (const agent of fixture.f.agents) {
      agent.workspacePath = directory
    }
    writeFileSync(join(directory, 'review-draft.json'), JSON.stringify(fixture.provider.draft))
    fixture.dispatcher.prepare(fixture.f.intent)
    const { workflowRunId } = await fixture.dispatcher.dispatch(fixture.f.call)
    await vi.waitFor(() => expect(fixture.authority.get(workflowRunId)?.status).toBe('completed'))
    const accepted = fixture.dispatcher.promote('intent').contract
    if (accepted.status !== 'accepted') {
      throw new Error('Review fixture was not accepted')
    }
    reviewDeliveryHandler(fixture.dispatcher)({
      request: { contractId: 'contract', grantId: 'grant', idempotencyKey: 'fixture-delivery' },
      authorization: fixture.f.call.authorization,
      assertCurrent: () => {}
    })
    seedReviewCanaryRoom({
      repository: rooms,
      kernel: fixture.f.kernel,
      roomId: 'room',
      memberIds: fixture.f.agents.map((agent) => agent.id),
      coordinatorId: 'coordinator'
    })
    rooms.appendEvent({
      schemaVersion: 2,
      roomId: 'room',
      id: 'fixture-note',
      idempotencyKey: 'fixture-note',
      type: 'message',
      actor: { kind: 'operator', id: 'studio:canary' },
      body: 'Simulated provider UI fixture; no live-provider acceptance.',
      correlationId: 'fixture-note',
      createdAt: fixture.f.now
    })
    const sha256 = createHash('sha256')
      .update(readFileSync(join(directory, 'review-draft.json')))
      .digest('hex')
    writeFileSync(
      join(directory, 'fixture-origin.json'),
      JSON.stringify({ evidenceKind: 'simulated-provider', sha256 })
    )
    fixture.f.closeKernel()
    // Fixture hooks remove their kernel; keep a closed snapshot for all UI negatives.
    cpSync(join(directory, 'kernel-fixture.sqlite'), join(directory, 'kernel.sqlite'))
    return { directory, sha256 }
  } finally {
    rooms.close()
    fixture.db.close()
    fixture.f.closeKernel()
  }
}
