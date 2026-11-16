// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RoomAgentGrantControls } from './RoomAgentGrantControls'

const listGrants = vi.fn()
const issueGrant = vi.fn()
const revokeGrant = vi.fn()
const member = {
  schemaVersion: 2 as const,
  roomId: 'room-a',
  agentId: 'agent-a',
  role: 'member' as const,
  status: 'active' as const,
  joinedAt: '2026-09-12T10:00:00.000Z'
}
const agent = {
  id: 'agent-a',
  system: 'codex' as const,
  displayName: 'Codex A',
  workspaceId: 'workspace-a',
  workspacePath: '/tmp/a',
  createdAt: '2026-09-12T10:00:00.000Z',
  lastOpenedAt: '2026-09-12T10:00:00.000Z',
  tabId: 'tab-a'
}
const grant = {
  grantId: 'grant-a',
  roomId: 'room-a',
  subjectAgentId: 'agent-a',
  issuedBy: 'studio:local-user',
  issuedAt: '2026-09-12T10:00:00.000Z',
  status: 'active' as const,
  maxRoundTrips: 1,
  remainingRoundTrips: 1
}

describe('RoomAgentGrantControls', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { roomV2: { listGrants, issueGrant, revokeGrant } }
    })
  })
  afterEach(cleanup)

  it('defaults to ordinary Room rights and adds coordination purpose only after explicit selection', async () => {
    listGrants
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { ...grant, actions: ['room.post', 'room.wake', 'task.dispatch', 'workflow.advance'] }
      ])
    issueGrant.mockResolvedValue(grant)
    render(
      <RoomAgentGrantControls
        roomId="room-a"
        members={[member]}
        agents={[agent]}
        disabled={false}
      />
    )
    await screen.findByText('Not authorized')
    const purpose = screen.getByRole('combobox', { name: 'Grant type' })
    expect(purpose).toHaveValue('room')
    fireEvent.change(purpose, { target: { value: 'review_coordination' } })
    fireEvent.click(screen.getByRole('button', { name: 'Grant review coordination' }))
    await waitFor(() =>
      expect(issueGrant).toHaveBeenCalledWith(
        expect.objectContaining({
          purpose: 'review_coordination',
          maxRoundTrips: 1,
          agentId: 'agent-a'
        })
      )
    )
    expect(
      await screen.findByText(
        'Granted actions: Post to group · Wake member · Dispatch task · Advance workflow'
      )
    ).toBeVisible()
    expect(screen.queryByRole('combobox')).toBeNull()
  })

  it('keeps a spent coordination grant revocable instead of silently renewing ordinary rights', async () => {
    listGrants.mockResolvedValue([
      {
        ...grant,
        remainingRoundTrips: 0,
        actions: ['room.post', 'room.wake', 'task.dispatch', 'workflow.advance']
      }
    ])
    render(
      <RoomAgentGrantControls
        roomId="room-a"
        members={[member]}
        agents={[agent]}
        disabled={false}
      />
    )
    expect(await screen.findByRole('button', { name: 'Revoke' })).toBeEnabled()
    expect(screen.getByText('Remaining group requests: 0/1')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Renew once' })).toBeNull()
    expect(issueGrant).not.toHaveBeenCalled()
  })

  it('lets the operator explicitly issue and revoke one bounded Agent grant', async () => {
    listGrants.mockResolvedValueOnce([]).mockResolvedValueOnce([grant]).mockResolvedValueOnce([])
    issueGrant.mockResolvedValue(grant)
    revokeGrant.mockResolvedValue({ ...grant, status: 'revoked' })
    render(
      <RoomAgentGrantControls
        roomId="room-a"
        members={[member]}
        agents={[agent]}
        disabled={false}
      />
    )

    await screen.findByText('Not authorized')
    fireEvent.click(screen.getByRole('button', { name: 'Authorize once' }))
    await waitFor(() =>
      expect(issueGrant).toHaveBeenCalledWith(
        expect.objectContaining({ roomId: 'room-a', agentId: 'agent-a', maxRoundTrips: 1 })
      )
    )
    expect(await screen.findByText('1 request remaining')).toBeVisible()

    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    await waitFor(() =>
      expect(revokeGrant).toHaveBeenCalledWith({ roomId: 'room-a', grantId: 'grant-a' })
    )
    expect(await screen.findByText('Not authorized')).toBeVisible()
  })

  it('does not expose a removed member as an authorization target', async () => {
    listGrants.mockResolvedValue([])
    render(
      <RoomAgentGrantControls
        roomId="room-a"
        members={[{ ...member, status: 'left', leftAt: '2026-09-12T11:00:00.000Z' }]}
        agents={[agent]}
        disabled={false}
      />
    )
    await waitFor(() => expect(listGrants).toHaveBeenCalledWith({ roomId: 'room-a' }))
    expect(screen.queryByText('Codex A')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Authorize once' })).not.toBeInTheDocument()
  })

  it.each(['openclaw', 'workbuddy'] as const)(
    'does not offer an unusable proactive grant for %s',
    async (system) => {
      listGrants.mockResolvedValue([])
      render(
        <RoomAgentGrantControls
          roomId="room-a"
          members={[member]}
          agents={[{ ...agent, system }]}
          disabled={false}
        />
      )

      await screen.findByText('Not authorized')
      expect(screen.getByText(/暂不支持主动发起 Room 协作/)).toBeVisible()
      expect(screen.getByRole('button', { name: 'Authorize once' })).toBeDisabled()
      expect(issueGrant).not.toHaveBeenCalled()
    }
  )

  it.each(['claude', 'hermes'] as const)(
    'offers a grant to %s, whose turns carry Room tools',
    async (system) => {
      listGrants.mockResolvedValue([])
      render(
        <RoomAgentGrantControls
          roomId="room-a"
          members={[member]}
          agents={[{ ...agent, system }]}
          disabled={false}
        />
      )
      await screen.findByText('Not authorized')
      expect(screen.getByRole('button', { name: 'Authorize once' })).toBeEnabled()
    }
  )

  it('can revoke a previously issued grant even when native tools are unavailable', async () => {
    listGrants.mockResolvedValueOnce([grant]).mockResolvedValueOnce([])
    revokeGrant.mockResolvedValue({ ...grant, status: 'revoked' })
    render(
      <RoomAgentGrantControls
        roomId="room-a"
        members={[member]}
        agents={[{ ...agent, system: 'openclaw' }]}
        disabled={false}
      />
    )

    expect(await screen.findByText('1 request remaining')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }))
    await waitFor(() =>
      expect(revokeGrant).toHaveBeenCalledWith({ roomId: 'room-a', grantId: 'grant-a' })
    )
    expect(await screen.findByText('Not authorized')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Authorize once' })).toBeDisabled()
  })

  it('does not claim an Agent is unauthorized when authority could not be loaded', async () => {
    listGrants.mockRejectedValue(new Error('room_operator_grants_unavailable'))
    render(
      <RoomAgentGrantControls
        roomId="room-a"
        members={[member]}
        agents={[agent]}
        disabled={false}
      />
    )
    expect(await screen.findByText('Access status unavailable')).toBeVisible()
    expect(screen.queryByText('Not authorized')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Authorize once' })).toBeDisabled()
  })
})
