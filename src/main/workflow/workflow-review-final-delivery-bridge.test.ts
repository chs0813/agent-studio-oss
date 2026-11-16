import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { completedFileRound, nativeFixture } from './workflow-review-intent-native.fixture'
import { RoomV2EventSchema } from '../../shared/room-v2-types'
import { reviewDeliveryHandler } from './workflow-review-delivery-handler'
import { executeRoomWorkflowReviewDelivery } from '../room-v2/room-v2-workflow-review-delivery-tool'

// Composes the production tool executor/owner/store; Room reply persistence is not driven here.

let fixture: ReturnType<typeof nativeFixture>
beforeEach(() => {
  fixture = nativeFixture()
})
afterEach(() => {
  vi.restoreAllMocks()
  fixture.db.close()
  fixture.f.closeKernel()
})

/** A bridge call whose scope names the contract's own coordinator, as the real bridge supplies. */
function bridgeScope(
  source = fixture,
  overrides: { isCurrent?: () => boolean } = {}
): Parameters<typeof executeRoomWorkflowReviewDelivery>[0]['scope'] {
  const authorization = source.f.call.authorization
  if (authorization.provider !== 'codex') {
    throw new Error('fixture_coordinator_provider_unsupported')
  }
  return {
    caller: {
      roomId: authorization.roomId,
      agentId: authorization.agentId,
      sessionRef: authorization.sessionId,
      membershipEpoch: authorization.membershipEpoch
    },
    event: RoomV2EventSchema.parse({
      schemaVersion: 2,
      id: 'final-review-event',
      roomId: authorization.roomId,
      idempotencyKey: 'final-review-event',
      correlationId: 'final-review-event',
      type: 'message',
      sequence: 1,
      actor: { kind: 'operator', id: 'studio:test' },
      subjectAgentId: authorization.agentId,
      body: 'Deliver the accepted review',
      createdAt: source.f.now
    }),
    seenSequence: 1,
    reviewAuthorization: { ...authorization, provider: authorization.provider },
    isCurrent: overrides.isCurrent ?? (() => true)
  }
}

function bridgeCall(input: {
  idempotencyKey: string
  grantId?: string
  contractId?: string
  isCurrent?: () => boolean
}) {
  const handler = reviewDeliveryHandler(fixture.dispatcher)
  return executeRoomWorkflowReviewDelivery({
    arguments: {
      contractId: input.contractId ?? 'contract',
      grantId: input.grantId ?? 'grant',
      idempotencyKey: input.idempotencyKey
    },
    scope: bridgeScope(fixture, input.isCurrent ? { isCurrent: input.isCurrent } : {}),
    kernel: fixture.f.kernel,
    handler
  })
}

async function acceptedContract() {
  await completedFileRound(fixture)
  const accepted = fixture.dispatcher.promote('intent').contract
  expect(accepted.acceptedArtifact?.sha256).toMatch(/^sha256:[a-f0-9]{64}$/)
  expect(accepted.acceptedArtifactAuthority?.executionHostId).toBe('local')
  return accepted
}

describe('final delivery through the production Room tool bridge', () => {
  it('delivers once through the bridge and replays the same key without a second write or send', async () => {
    const accepted = await acceptedContract()
    const sendsAfterDispatch = fixture.provider.sends.length
    const first = bridgeCall({ idempotencyKey: 'deliver-1' })
    expect(first.success).toBe(true)
    expect(JSON.parse(first.text)).toMatchObject({
      deliveryRefId: 'workflow-delivery:contract',
      replayed: false
    })
    const delivered = fixture.f.kernel.getWorkflowReviewContract('contract')!
    expect(delivered.status).toBe('delivered')
    expect(delivered.acceptedDraftRefId).toBe(accepted.draftRefId)
    expect(delivered.acceptedArtifact).toEqual(accepted.acceptedArtifact)
    expect(delivered.acceptedArtifactAuthority).toEqual(accepted.acceptedArtifactAuthority)

    // The same idempotency key through the same bridge is a replay, not a second delivery.
    const again = bridgeCall({ idempotencyKey: 'deliver-1' })
    expect(again.success).toBe(true)
    expect(JSON.parse(again.text).replayed).toBe(true)
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')).toEqual(delivered)
    // Neither delivery attempt dispatched any provider work.
    expect(fixture.provider.sends.length).toBe(sendsAfterDispatch)
  })

  it('refuses a late or expired coordinator turn before the durable write', async () => {
    await acceptedContract()
    // isCurrent()===false models a turn the Room has fenced (superseded/expired): the bridge must
    // refuse before the store is reached, so the contract stays accepted and nothing is delivered.
    expect(() => bridgeCall({ idempotencyKey: 'deliver-late', isCurrent: () => false })).toThrow(
      'room_agent_tool_turn_denied'
    )
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('accepted')
  })

  it('refuses a different idempotency key after delivery rather than delivering twice', async () => {
    await acceptedContract()
    bridgeCall({ idempotencyKey: 'deliver-1' })
    expect(() => bridgeCall({ idempotencyKey: 'deliver-2' })).toThrow(
      'workflow_review_contract_transition_conflict'
    )
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('delivered')
  })

  it('denies a grant bound to another room before the durable write', async () => {
    await acceptedContract()
    // A grant scoped to a different room must not authorize this contract's delivery.
    const grant = fixture.f.kernel.getGrant('grant')!
    fixture.f.kernel.putGrant({
      ...grant,
      grantId: 'other-room-grant',
      scope: { kind: 'room', id: 'other-room' },
      versionHash: 'other-room-v1'
    })
    expect(() =>
      bridgeCall({ idempotencyKey: 'deliver-room', grantId: 'other-room-grant' })
    ).toThrow('room_review_grant_denied')
    expect(fixture.f.kernel.getWorkflowReviewContract('contract')?.status).toBe('accepted')
  })
})

const durableDirectories: string[] = []
afterEach(() => {
  for (const directory of durableDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('final delivery survives a restart without re-dispatch or drift', () => {
  it.each([false, true])(
    'keeps one delivered version across reopen (lost response=%s)',
    async (lostResponse) => {
      const directory = mkdtempSync(join(tmpdir(), 'review-final-delivery-restart-'))
      durableDirectories.push(directory)
      const dbPath = join(directory, 'orchestration.sqlite')
      const kernelPath = join(directory, 'kernel.sqlite')

      const first = nativeFixture(undefined, dbPath, kernelPath)
      await completedFileRound(first)
      const accepted = first.dispatcher.promote('intent').contract
      expect(accepted.acceptedArtifact).toBeDefined()
      expect(accepted.acceptedArtifactAuthority?.executionHostId).toBe('local')
      const sendsBeforeRestart = first.provider.sends.length
      const firstHandler = reviewDeliveryHandler(first.dispatcher)
      const deliver = () =>
        executeRoomWorkflowReviewDelivery({
          arguments: {
            contractId: 'contract',
            grantId: 'grant',
            idempotencyKey: 'deliver-restart'
          },
          scope: bridgeScope(first),
          kernel: first.f.kernel,
          handler: (input) => {
            const result = firstHandler(input)
            if (lostResponse) {
              throw new Error('simulated_delivery_response_lost_after_commit')
            }
            return result
          }
        })
      if (lostResponse) {
        expect(deliver).toThrow('simulated_delivery_response_lost_after_commit')
      } else {
        expect(deliver().success).toBe(true)
      }
      const deliveredRef = first.f.kernel.getWorkflowReviewContract('contract')!.deliveryRefId
      // Process death: release both stores through their own idempotent close.
      first.db.close()
      first.f.closeKernel()

      const reopened = nativeFixture(undefined, dbPath, kernelPath)
      // Restart must not dispatch provider work on its own.
      expect(reopened.provider.sends).toHaveLength(0)
      const persisted = reopened.f.kernel.getWorkflowReviewContract('contract')!
      expect(persisted.status).toBe('delivered')
      expect(persisted.deliveryRefId).toBe(deliveredRef)
      // The accepted version did not drift across the restart.
      expect(persisted.acceptedDraftRefId).toBe(accepted.draftRefId)
      expect(persisted.acceptedArtifact).toEqual(accepted.acceptedArtifact)
      expect(persisted.acceptedArtifactAuthority).toEqual(accepted.acceptedArtifactAuthority)
      const file = persisted.acceptedArtifact!
      expect(
        `sha256:${createHash('sha256')
          .update(readFileSync(fileURLToPath(file.uri)))
          .digest('hex')}`
      ).toBe(file.sha256)

      // A same-key replay after restart is still a replay, not a second delivery or a resend.
      const reopenedHandler = reviewDeliveryHandler(reopened.dispatcher)
      const replay = executeRoomWorkflowReviewDelivery({
        arguments: { contractId: 'contract', grantId: 'grant', idempotencyKey: 'deliver-restart' },
        scope: bridgeScope(reopened),
        kernel: reopened.f.kernel,
        handler: reopenedHandler
      })
      expect(replay.success).toBe(true)
      expect(JSON.parse(replay.text).replayed).toBe(true)
      expect(reopened.provider.sends).toHaveLength(0)
      expect(reopened.f.kernel.getWorkflowReviewContract('contract')).toEqual(persisted)
      // The pre-restart dispatch count is unchanged by delivery or replay.
      expect(sendsBeforeRestart).toBe(2)
      reopened.db.close()
      reopened.f.closeKernel()
    }
  )
})
