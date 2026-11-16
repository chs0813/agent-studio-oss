import { expect, it, vi } from 'vitest'
import { roomToolFixture } from './room-v2-agent-tool.fixture'

it('does not wake the answered member again when acknowledging its answer with @, but can ask another member', async () => {
  const f = await roomToolFixture()
  f.runtime.repository.putMember({
    schemaVersion: 2,
    roomId: 'room-a',
    agentId: 'c',
    role: 'member',
    status: 'active',
    joinedAt: new Date().toISOString()
  })
  const grant = f.kernel.getGrant('grant-a')!
  f.kernel.putGrant({ ...grant, status: 'revoked' })
  f.kernel.putGrant({
    ...grant,
    grantId: 'wide',
    versionHash: 'wide',
    constraints: { maxRoundTrips: 5 }
  })
  const starts = () => f.peer.writes.filter((frame) => frame.method === 'turn/start')
  f.peer.complete(f.session('a'), '@Beta 请回答')
  await vi.waitFor(() => expect(starts()).toHaveLength(2))
  f.peer.complete(f.session('b'), '@Alpha 答案在这里')
  await vi.waitFor(() => expect(starts()).toHaveLength(3))
  f.peer.complete(f.session('a'), '@Beta 收到。@Gamma 请补充。')
  await vi.waitFor(() =>
    expect(f.runtime.repository.getConversationBinding('room-a', 'c')).not.toBeNull()
  )
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(starts()).toHaveLength(4)
  const requests = f.runtime.repository
    .listEvents('room-a')
    .events.filter((event) => event.agentExchange?.phase === 'request')
  expect(requests.filter((event) => event.subjectAgentId === 'b')).toHaveLength(1)
  expect(requests.filter((event) => event.subjectAgentId === 'c')).toHaveLength(1)
})
