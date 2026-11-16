// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ManagedAgentRoomGrantPanel } from './ManagedAgentRoomGrantPanel'
import type { RoomV2Snapshot } from '../../../../shared/room-v2-api-types'

const getRoom = vi.fn()
const list = vi.fn()
const listGrants = vi.fn()
const issueGrant = vi.fn()
const revokeGrant = vi.fn()
const now = '2026-10-04T00:00:00Z'
const snapshot: RoomV2Snapshot = {
  room: {
    schemaVersion: 2,
    id: 'room-a',
    idempotencyKey: 'create',
    kind: 'group',
    title: 'Group A',
    status: 'active',
    defaultPolicy: 'mention_only',
    createdBy: { kind: 'operator', id: 'studio:local-user' },
    createdAt: now,
    updatedAt: now
  },
  members: ['agent-a', 'agent-b'].map((agentId) => ({
    schemaVersion: 2,
    roomId: 'room-a',
    agentId,
    role: 'member',
    status: 'active',
    joinedAt: now
  })),
  attentionItems: []
}
const grant = {
  grantId: 'grant-a',
  roomId: 'room-a',
  subjectAgentId: 'agent-a',
  issuedAt: now,
  issuedBy: 'studio:local-user',
  status: 'active' as const,
  maxRoundTrips: 1,
  remainingRoundTrips: 1
}
beforeEach(() => {
  vi.resetAllMocks()
  getRoom.mockResolvedValue(snapshot)
  list.mockResolvedValue(
    snapshot.members.map(({ agentId }) => ({ id: agentId, system: 'codex', displayName: agentId }))
  )
  listGrants.mockResolvedValue([])
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: { roomV2: { getRoom, listGrants, issueGrant, revokeGrant }, managedAgents: { list } }
  })
})
afterEach(cleanup)

it('reuses bounded group grant controls for only the selected Agent and reports both mutations', async () => {
  listGrants.mockResolvedValueOnce([]).mockResolvedValueOnce([grant]).mockResolvedValueOnce([])
  issueGrant.mockResolvedValue(grant)
  revokeGrant.mockResolvedValue({ ...grant, status: 'revoked' })
  const changed = vi.fn()
  render(<ManagedAgentRoomGrantPanel agentId="agent-a" roomId="room-a" onChange={changed} />)
  await screen.findByText('agent-a')
  expect(screen.queryByText('agent-b')).toBeNull()
  expect(getRoom).toHaveBeenCalledExactlyOnceWith({ roomId: 'room-a' })
  fireEvent.click(await screen.findByRole('button', { name: 'Authorize once' }))
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
  expect(issueGrant).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      agentId: 'agent-a',
      roomId: 'room-a',
      maxRoundTrips: 1
    })
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }))
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(2))
  expect(revokeGrant).toHaveBeenCalledExactlyOnceWith({ roomId: 'room-a', grantId: 'grant-a' })
})

it('reports a failed authority read without offering a mutation', async () => {
  getRoom.mockRejectedValue(new Error('room_unavailable'))
  render(<ManagedAgentRoomGrantPanel agentId="agent-a" roomId="room-a" onChange={() => {}} />)
  expect((await screen.findByRole('alert')).textContent).toBe('room_unavailable')
  expect(screen.queryByRole('button')).toBeNull()
  expect(issueGrant).not.toHaveBeenCalled()
})

it('uses fresh membership rather than the earlier read-only projection', async () => {
  getRoom.mockResolvedValue({
    ...snapshot,
    members: snapshot.members.filter((m) => m.agentId !== 'agent-a')
  })
  render(<ManagedAgentRoomGrantPanel agentId="agent-a" roomId="room-a" onChange={() => {}} />)
  await screen.findByText('Left')
  expect(screen.queryByRole('button')).toBeNull()
})

it('does not allow grants in an archived group', async () => {
  getRoom.mockResolvedValue({ ...snapshot, room: { ...snapshot.room, status: 'archived' } })
  render(<ManagedAgentRoomGrantPanel agentId="agent-a" roomId="room-a" onChange={() => {}} />)
  const button = await screen.findByRole('button', { name: 'Authorize once' })
  expect(button.hasAttribute('disabled')).toBe(true)
  fireEvent.click(button)
  expect(issueGrant).not.toHaveBeenCalled()
})

it('ignores a late response from a previously selected group', async () => {
  let release: (value: RoomV2Snapshot) => void = () => {}
  getRoom.mockReturnValueOnce(
    new Promise<RoomV2Snapshot>((resolve) => {
      release = resolve
    })
  )
  const { rerender } = render(
    <ManagedAgentRoomGrantPanel agentId="agent-a" roomId="old-room" onChange={() => {}} />
  )
  rerender(<ManagedAgentRoomGrantPanel agentId="agent-a" roomId="room-a" onChange={() => {}} />)
  await screen.findByText('agent-a')
  release({ ...snapshot, room: { ...snapshot.room, status: 'archived' } })
  await waitFor(() => expect(listGrants).toHaveBeenCalledExactlyOnceWith({ roomId: 'room-a' }))
  expect(screen.getByRole('button', { name: 'Authorize once' }).hasAttribute('disabled')).toBe(
    false
  )
})
