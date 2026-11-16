// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ManagedAgentAccessPanel } from './ManagedAgentAccessPanel'
import type { ManagedAgentAccessSnapshot } from '../../../../shared/managed-agent-access-types'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)

const facts = {
  sessionId: 'private-a',
  source: 'thread/resume',
  observedAt: '2026-10-04T00:00:00Z',
  model: 'private-model',
  modelProvider: null,
  approvalPolicy: null,
  sandbox: null
} as const

function snapshot(reported: boolean): ManagedAgentAccessSnapshot {
  return {
    observedAt: facts.observedAt,
    roomAuthorityAvailable: true,
    agents: [
      {
        agentId: 'agent-a',
        capabilities: null,
        runtimeFacts: facts,
        rooms: [
          {
            roomId: 'room-a',
            title: 'Group',
            roomStatus: 'active',
            memberStatus: 'active',
            grants: [],
            runtimeFacts: reported
              ? { ...facts, sessionId: 'room-a-session', model: 'group-model' }
              : null
          }
        ]
      }
    ]
  }
}

describe('directory group session report', () => {
  it('labels provider-owned Auto records without claiming the final upstream', () => {
    const access = snapshot(true)
    const agent = access.agents[0]
    if (!agent) {
      throw new Error('Agent fixture missing')
    }
    agent.runtimeFacts = { ...facts, source: 'session.summary', model: 'private-saved-model' }
    const room = agent.rooms[0]
    if (!room) {
      throw new Error('Group fixture missing')
    }
    room.runtimeFacts = {
      ...facts,
      sessionId: 'room-saved-session',
      source: 'session.summary',
      model: 'agent-gateway/auto'
    }
    const refresh = vi.fn()
    render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        access={access}
        loading={false}
        onRefresh={refresh}
      />
    )
    expect(screen.getByText(/provider-owned record/)).toBeTruthy()
    expect(screen.queryByText('agent-gateway/auto')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Group session report' }))
    expect(screen.getByText('private-saved-model')).toBeTruthy()
    expect(screen.getByText('agent-gateway/auto')).toBeTruthy()
    expect(screen.getAllByText(/session.summary/)).toHaveLength(2)
    expect(screen.getByText(/an Auto route is not proof of the final upstream model/)).toBeTruthy()
    expect(refresh).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'reads the group report without changing private or grant controls (%s)',
    (reported) => {
      const onRefresh = vi.fn()
      const { container } = render(
        <ManagedAgentAccessPanel
          agentId="agent-a"
          access={snapshot(reported)}
          loading={false}
          onRefresh={onRefresh}
        />
      )
      expect(screen.getByText('private-model')).toBeTruthy()
      expect(screen.queryByText('group-model')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Group session report' }))
      const room = container.querySelector('[data-agent-access-room="room-a"]')
      if (!(room instanceof HTMLElement)) {
        throw new Error('Group report container missing')
      }
      const scope = within(room)
      expect(scope.queryByText('private-model')).toBeNull()
      if (reported) {
        expect(scope.getByText('group-model')).toBeTruthy()
      } else {
        expect(scope.getByText('Not confirmed')).toBeTruthy()
      }
      expect(scope.getByText(/this group’s own conversation/)).toBeTruthy()
      expect(screen.getByText('private-model')).toBeTruthy()
      expect(scope.getByRole('button', { name: 'Manage group permissions' })).toBeTruthy()
      expect(onRefresh).not.toHaveBeenCalled()
    }
  )
})
