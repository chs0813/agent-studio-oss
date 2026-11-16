import { expect, it, vi } from 'vitest'
import { reportRosterDrift } from './studio-roster-drift'
import { departmentDirectory, member, roomSnapshot } from './studio-ticket.fixture'

function run(members: string[], latestState: string | null = null) {
  const directory = departmentDirectory('room-dev')
  const snapshot = roomSnapshot(
    'room-dev',
    members.map((agentId) => member('room-dev', agentId))
  )
  const events = {
    append: vi.fn(),
    latest: vi.fn(() => (latestState ? { state: latestState } : null))
  }
  reportRosterDrift({ directory: () => directory, getRoom: () => snapshot, events })
  return events
}

it('says nothing when posts and Room members agree', () => {
  const events = run(['lead', 'eng'])
  expect(events.append).not.toHaveBeenCalled()
})

it('reports a post holder who is not in the Room and a member whose post is gone, without changing either', () => {
  const events = run(['lead', 'stranger'])
  expect(events.append).toHaveBeenCalledWith(
    expect.objectContaining({
      state: 'roster_drift',
      reason: 'post_without_room',
      agentId: 'eng',
      roomId: 'room-dev'
    })
  )
  expect(events.append).toHaveBeenCalledWith(
    expect.objectContaining({
      state: 'roster_drift',
      reason: 'in_room_without_post',
      agentId: 'stranger'
    })
  )
})

it('records when a reported difference has been resolved', () => {
  const events = run(['lead', 'eng'], 'roster_drift')
  expect(events.append).toHaveBeenCalledWith(
    expect.objectContaining({ state: 'roster_consistent', agentId: 'eng' })
  )
})

it('skips a Room that is archived or unreadable', () => {
  const directory = departmentDirectory('room-dev')
  const events = { append: vi.fn(), latest: vi.fn(() => null) }
  reportRosterDrift({
    directory: () => directory,
    getRoom: () => {
      throw new Error('missing')
    },
    events
  })
  expect(events.append).not.toHaveBeenCalled()
})
