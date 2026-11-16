// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ManagedAgentAccessPanel } from './ManagedAgentAccessPanel'
import type { ManagedAgentAccessSnapshot } from '../../../../shared/managed-agent-access-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../../../shared/agent-studio/native-session-capability-types'

vi.mock('./ManagedAgentRoomGrantPanel', () => ({
  ManagedAgentRoomGrantPanel: ({
    agentId,
    roomId,
    onChange
  }: {
    agentId: string
    roomId: string
    onChange: () => void
  }) => (
    <button data-testid="existing-group-controls" onClick={onChange}>
      {agentId}:{roomId}
    </button>
  )
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)
describe('workspace owner presentation', () => {
  it.each(['local', 'ssh:box', 'runtime:peer', null] as const)(
    'displays owner %s without claiming a sandbox or approval',
    (hostId) => {
      render(
        <ManagedAgentAccessPanel
          agentId="agent-a"
          loading={false}
          onRefresh={() => {}}
          access={{
            observedAt: '2026-10-04T00:00:00Z',
            roomAuthorityAvailable: false,
            agents: [
              {
                agentId: 'agent-a',
                capabilities: null,
                rooms: [],
                workspace: { id: 'folder:work', path: '/configured/work', hostId }
              }
            ]
          }}
        />
      )
      expect(screen.getByText('/configured/work')).toBeTruthy()
      expect(
        within(screen.getByText('Workspace and native execution policy').parentElement!).getByText(
          hostId === 'local' ? 'This runtime host' : (hostId ?? 'Not confirmed'),
          {
            selector: 'dd[data-agent-workspace-host]'
          }
        )
      ).toBeTruthy()
      expect(screen.getByText(/does not grant project access/)).toBeTruthy()
      expect(screen.getByText(/Only reported observations/)).toBeTruthy()
      expect(screen.queryByRole('checkbox')).toBeNull()
    }
  )
  it('keeps older hosts without workspace facts explicit', () => {
    render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        loading={false}
        onRefresh={() => {}}
        access={{
          observedAt: '2026-10-04T00:00:00Z',
          roomAuthorityAvailable: false,
          agents: [
            {
              agentId: 'agent-a',
              capabilities: null,
              rooms: []
            }
          ]
        }}
      />
    )
    expect(screen.getByText('Workspace and native execution policy')).toBeTruthy()
    expect(screen.queryByText('This runtime host')).toBeNull()
  })
})
describe('native bridge policy presentation', () => {
  it.each(['thread-scoped', 'room-namespace'] as const)(
    'shows %s source facts without an approval or sandbox switch',
    (toolBridge) => {
      render(
        <ManagedAgentAccessPanel
          agentId="agent-a"
          loading={false}
          onRefresh={() => {}}
          access={{
            observedAt: '2026-10-04T00:00:00Z',
            roomAuthorityAvailable: false,
            agents: [
              {
                agentId: 'agent-a',
                capabilities: null,
                rooms: [],
                hostPolicy: {
                  generalApproval: toolBridge === 'thread-scoped' ? 'decline' : 'cancelled',
                  toolBridge,
                  sandboxOverride: null
                }
              }
            ]
          }}
        />
      )
      expect(
        screen.getByText(
          toolBridge === 'thread-scoped'
            ? 'Tools registered for the current native thread'
            : 'Tools in this connection’s group namespace'
        )
      ).toBeTruthy()
      expect(screen.getByText('No override; native runtime configuration applies')).toBeTruthy()
      expect(screen.getByText(/not file\/network isolation/)).toBeTruthy()
      expect(screen.queryByRole('checkbox')).toBeNull()
    }
  )
  it('displays only a configured override rather than claiming a measured sandbox', () => {
    render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        loading={false}
        onRefresh={() => {}}
        access={{
          observedAt: '2026-10-04T00:00:00Z',
          roomAuthorityAvailable: false,
          agents: [
            {
              agentId: 'agent-a',
              capabilities: null,
              rooms: [],
              hostPolicy: {
                generalApproval: 'decline',
                toolBridge: 'thread-scoped',
                sandboxOverride: 'read-only'
              }
            }
          ]
        }}
      />
    )
    expect(screen.getByText('Read-only override configured')).toBeTruthy()
    expect(screen.queryByText('Isolated')).toBeNull()
  })
})
const access: ManagedAgentAccessSnapshot = {
  observedAt: '2026-10-04T00:00:00Z',
  roomAuthorityAvailable: true,
  agents: [
    {
      agentId: 'agent-a',
      capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.codexAppServer,
      rooms: [
        {
          roomId: 'room-a',
          title: 'Group A',
          roomStatus: 'active',
          memberStatus: 'active',
          grants: [
            {
              grantId: 'g',
              roomId: 'room-a',
              subjectAgentId: 'agent-a',
              issuedBy: 'studio:local-user',
              issuedAt: '2026-10-04T00:00:00Z',
              status: 'active',
              maxRoundTrips: 3,
              remainingRoundTrips: 2,
              actions: ['room.post', 'room.wake']
            }
          ]
        }
      ]
    }
  ]
}

describe('Agent permissions panel', () => {
  it('disables refresh while loading and distinguishes unavailable Room facts from no membership', () => {
    const { rerender } = render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        access={{
          ...access,
          roomAuthorityAvailable: false,
          agents: [{ ...access.agents[0], capabilities: null, rooms: [] }]
        }}
        loading={true}
        onRefresh={() => {}}
      />
    )
    expect(
      screen.getByRole('button', { name: 'Refresh permissions' }).hasAttribute('disabled')
    ).toBe(true)
    expect(screen.queryByText('No group membership recorded.')).toBeNull()
    expect(screen.getAllByText('Not confirmed').length).toBeGreaterThan(0)
    rerender(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        access={{ ...access, agents: [{ ...access.agents[0], rooms: [] }] }}
        loading={false}
        onRefresh={() => {}}
      />
    )
    expect(screen.getByText('No group membership recorded.')).toBeTruthy()
  })
  it('displays exact Room actions and refreshes without exposing mutation controls', () => {
    const refresh = vi.fn()
    const { container } = render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        access={access}
        loading={false}
        onRefresh={refresh}
      />
    )
    expect(screen.getByText('Post to group · Wake member')).toBeTruthy()
    expect(screen.queryByText('Dispatch task')).toBeNull()
    expect(container.querySelector('input, select, textarea')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh permissions' }))
    expect(refresh).toHaveBeenCalledOnce()
  })
  it('does not claim permission facts from an old host or for a different Agent', () => {
    const { rerender } = render(
      <ManagedAgentAccessPanel agentId="agent-a" loading={false} onRefresh={() => {}} />
    )
    expect(screen.getByText('This runtime does not provide permission facts.')).toBeTruthy()
    rerender(
      <ManagedAgentAccessPanel
        agentId="other"
        access={access}
        loading={false}
        onRefresh={() => {}}
      />
    )
    expect(screen.queryByText('Group A')).toBeNull()
  })
  it('keeps revoked and exhausted grants visible without presenting actions as usable', () => {
    const room = access.agents[0].rooms[0]
    render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        access={{
          ...access,
          agents: [
            {
              ...access.agents[0],
              rooms: [
                {
                  ...room,
                  grants: [
                    { ...room.grants[0], status: 'revoked' },
                    { ...room.grants[0], grantId: 'g2', remainingRoundTrips: 0 }
                  ]
                }
              ]
            }
          ]
        }}
        loading={false}
        onRefresh={() => {}}
      />
    )
    expect(screen.getAllByText('No currently usable granted actions')).toHaveLength(2)
    expect(screen.queryByText('Post to group · Wake member')).toBeNull()
  })
  it('expands the existing group controls for this identity and refreshes after mutations', () => {
    const refresh = vi.fn()
    render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        access={access}
        loading={false}
        onRefresh={refresh}
      />
    )
    expect(screen.queryByTestId('existing-group-controls')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Manage group permissions' }))
    expect(screen.getByTestId('existing-group-controls').textContent).toBe('agent-a:room-a')
    fireEvent.click(screen.getByTestId('existing-group-controls'))
    expect(refresh).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByRole('button', { name: 'Close permission controls' }))
    expect(screen.queryByTestId('existing-group-controls')).toBeNull()
  })
  it('labels the exhausted group request budget without hiding separate review actions', () => {
    const room = access.agents[0].rooms[0]
    render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        loading={false}
        onRefresh={() => {}}
        access={{
          ...access,
          agents: [
            {
              ...access.agents[0],
              rooms: [
                {
                  ...room,
                  grants: [
                    {
                      ...room.grants[0],
                      remainingRoundTrips: 0,
                      actions: ['room.post', 'room.wake', 'task.dispatch', 'workflow.advance']
                    }
                  ]
                }
              ]
            }
          ]
        }}
      />
    )
    expect(screen.getByText('Dispatch task · Advance workflow')).toBeTruthy()
    expect(screen.queryByText('Post to group · Wake member')).toBeNull()
    expect(screen.getByText(/Group request budget exhausted/)).toBeTruthy()
  })
  it.each(['archived', 'left'] as const)('does not offer management for %s membership', (state) => {
    const room = access.agents[0].rooms[0]
    render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        loading={false}
        onRefresh={() => {}}
        access={{
          ...access,
          agents: [
            {
              ...access.agents[0],
              rooms: [
                {
                  ...room,
                  ...(state === 'left'
                    ? { memberStatus: 'left' as const }
                    : { roomStatus: 'archived' as const })
                }
              ]
            }
          ]
        }}
      />
    )
    expect(
      screen.getByRole('button', { name: 'Manage group permissions' }).hasAttribute('disabled')
    ).toBe(true)
  })
})
describe('retiring a session left behind in a Room', () => {
  const room = (sessionRetirable: boolean) => ({
    roomId: 'room-1',
    title: '旧群',
    roomStatus: 'archived' as const,
    memberStatus: 'active' as const,
    sessionRetirable,
    grants: []
  })
  const view = (sessionRetirable: boolean, onRefresh = () => {}) =>
    render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        loading={false}
        onRefresh={onRefresh}
        access={{
          observedAt: '2026-10-04T00:00:00Z',
          roomAuthorityAvailable: true,
          agents: [{ agentId: 'agent-a', capabilities: null, rooms: [room(sessionRetirable)] }]
        }}
      />
    )

  it('asks twice before retiring, then refreshes', async () => {
    const retireRoomSession = vi.fn(async () => ({ sessionRef: 's' }))
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { managedAgents: { retireRoomSession } }
    })
    const onRefresh = vi.fn()
    view(true, onRefresh)
    fireEvent.click(screen.getByRole('button', { name: 'Retire this session' }))
    expect(retireRoomSession).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Retire session' }))
    await vi.waitFor(() => expect(onRefresh).toHaveBeenCalled())
    expect(retireRoomSession).toHaveBeenCalledWith({ agentId: 'agent-a', roomId: 'room-1' })
  })

  it('offers nothing for a Room whose session is not retirable', () => {
    view(false)
    expect(screen.queryByRole('button', { name: 'Retire this session' })).toBeNull()
  })
})
