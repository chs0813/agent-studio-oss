import { describe, expect, it } from 'vitest'
import { roomToolFixture } from './room-v2-agent-tool.fixture'

async function fixture() {
  const f = await roomToolFixture()
  f.runtime.repository.contextPolicy.configure(
    'room-a',
    { kind: 'operator', id: 'owner' },
    {
      confidentiality: 'non_confidential',
      itemSessions: true,
      updatedAt: new Date().toISOString()
    }
  )
  return f
}

describe('Brief editing through the owned native tool bridge', () => {
  it('lets the current moderator begin an item, follow its reference and publish a brief', async () => {
    const f = await fixture()
    const member = f.runtime.repository
      .listMembers('room-a')
      .find((entry) => entry.agentId === 'a')!
    f.runtime.repository.putMember({ ...member, role: 'moderator' })
    const begin = await f.peer.call(f.session('a'), 'room_begin_item', {
      kind: 'chat',
      title: 'Release',
      idempotencyKey: 'release'
    })
    expect(begin.success).toBe(true)
    const reference = f.runtime.repository.briefs.pendingReferences('room-a', {
      kind: 'agent',
      id: 'a'
    })[0]!
    expect(
      (await f.peer.call(f.session('a'), reference.link.tool, reference.link.arguments)).success
    ).toBe(true)
    expect(
      (
        await f.peer.call(f.session('a'), 'room_update_brief', {
          summary: 'Release approved.',
          parentId: null
        })
      ).success
    ).toBe(true)
    expect(f.runtime.repository.briefs.read('room-a', { kind: 'agent', id: 'a' })?.summary).toBe(
      'Release approved.'
    )
    expect(
      (
        await f.peer.call(f.session('a'), 'room_update_brief', {
          summary: 'Stale edit.',
          parentId: null
        })
      ).success
    ).toBe(false)
  })

  it('denies a regular member and rejects injected room identity', async () => {
    const f = await fixture()
    expect(
      (
        await f.peer.call(f.session('a'), 'room_update_brief', {
          summary: 'Unauthorized.',
          parentId: null
        })
      ).success
    ).toBe(false)
    expect(
      (
        await f.peer.call(f.session('a'), 'room_begin_item', {
          kind: 'chat',
          title: 'Injected',
          idempotencyKey: 'x',
          roomId: 'room-b'
        })
      ).success
    ).toBe(false)
  })
})
