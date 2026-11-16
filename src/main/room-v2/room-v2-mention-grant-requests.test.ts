import { describe, expect, it, vi } from 'vitest'
import { roomToolFixture } from './room-v2-agent-tool.fixture'
import { decideMentionGrantRequest, mentionRouterFor } from './room-v2-mention-grant-requests'
import { studioApprovalsFor } from '../studio-messaging/studio-approval-runtime'

type Fixture = Awaited<ReturnType<typeof roomToolFixture>>

// The same composition the IPC handler uses.
function decide(f: Fixture, attentionId: string, decision: 'approve' | 'dismiss') {
  const route = mentionRouterFor(f.runtime.repository)
  if (!route) {
    throw new Error('no mention routing')
  }
  return decideMentionGrantRequest(
    {
      repository: f.runtime.repository,
      issueGrant: (request) => f.runtime.issueOperatorGrant(request),
      route,
      now: () => new Date()
    },
    { roomId: 'room-a', attentionId, decision }
  )
}

async function ungrantedAsk(grantState: 'revoked' | 'exhausted' = 'revoked') {
  const f = await roomToolFixture()
  const grant = f.kernel.getGrant('grant-a')
  if (grant && grantState === 'revoked') {
    f.kernel.putGrant({ ...grant, status: 'revoked' })
  }
  if (grant && grantState === 'exhausted') {
    // The fixture grant allows one round trip; record it as already spent.
    f.runtime.repository.appendEvent({
      schemaVersion: 2,
      id: 'spent',
      idempotencyKey: 'spent',
      correlationId: 'spent',
      roomId: 'room-a',
      type: 'message',
      actor: { kind: 'agent', id: 'a' },
      subjectAgentId: 'b',
      body: 'earlier ask',
      agentExchange: {
        phase: 'request',
        requestId: 'spent',
        grantId: grant.grantId,
        grantVersion: grant.versionHash,
        requesterId: 'a',
        requesterEpoch: 0,
        responderId: 'b',
        responderEpoch: 0
      },
      createdAt: new Date().toISOString()
    })
  }
  const turnStarts = () => f.peer.writes.filter((frame) => frame.method === 'turn/start')
  f.peer.complete(f.session('a'), '@Beta 帮我看一下')
  await vi.waitFor(() =>
    expect(
      f.runtime.repository.listAttentionItems('room-a').map((item) => item.category)
    ).toContain('approval_required')
  )
  const request = f.runtime.repository
    .listAttentionItems('room-a')
    .find((item) => item.category === 'approval_required')
  if (!request) {
    throw new Error('no mention grant request')
  }
  return { f, turnStarts, request }
}

describe('a member @ without a Room grant', () => {
  it('uses WP16 for the decision and resumes only the original Room action once', async () => {
    const { f, turnStarts, request } = await ungrantedAsk()
    expect(request.id).toMatch(/^studio-approval-/)
    const stored = f.runtime.repository.getEventById('room-a', request.source.id)
    expect(stored?.roomMentionAction).toMatchObject({ schemaVersion: 1, kind: 'grant' })
    const queue = studioApprovalsFor(f.runtime.repository)
    expect(queue.list().some((entry) => entry.attentionId === request.id)).toBe(true)
    const input = { roomId: 'room-a', attentionId: request.id, decision: 'approve' }
    expect(queue.decide(input)).toBe('applied')
    expect(queue.decide(input)).toBe('already_handled')
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(2))
    const claim = f.runtime.repository
      .listEvents('room-a')
      .events.find(
        (event) =>
          event.roomMentionExecution?.requestId === request.source.id &&
          event.roomMentionExecution.state === 'claimed'
      )
    expect(claim).toBeDefined()
  })

  it('asks the operator instead of dropping the @, and sends it once approved', async () => {
    const { f, turnStarts, request } = await ungrantedAsk()
    // Alpha's own turn only: Beta was not woken without the operator.
    expect(turnStarts()).toHaveLength(1)
    expect(request).toMatchObject({ status: 'open', source: { kind: 'event' } })

    expect(decide(f, request.id, 'approve')).toBe('applied')
    expect(decide(f, request.id, 'dismiss')).toBe('already_handled')

    await vi.waitFor(() => expect(turnStarts()).toHaveLength(2))
    expect(JSON.stringify(turnStarts()[1])).toContain('帮我看一下')
    expect(
      f.runtime.repository.listAttentionItems('room-a').find((item) => item.id === request.id)
        ?.status
    ).toBe('resolved')
    expect(f.runtime.listOperatorGrants('room-a').some((g) => g.status === 'active')).toBe(true)
  })

  it('leaves the @ unsent when the operator dismisses it', async () => {
    const { f, turnStarts, request } = await ungrantedAsk()
    decide(f, request.id, 'dismiss')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(turnStarts()).toHaveLength(1)
    expect(f.runtime.listOperatorGrants('room-a').some((g) => g.status === 'active')).toBe(false)
  })

  it('asks again when the grant is used up, and approving replaces it', async () => {
    const { f, turnStarts, request } = await ungrantedAsk('exhausted')
    expect(turnStarts()).toHaveLength(1)
    decide(f, request.id, 'approve')
    await vi.waitFor(() => expect(turnStarts()).toHaveLength(2))
    const active = f.runtime.listOperatorGrants('room-a').filter((g) => g.status === 'active')
    // The approved grant renews with each operator message, so it is not asked about every 10.
    expect(active.map((g) => [g.maxRoundTrips, g.renewing])).toEqual([[30, true]])
  })
})
