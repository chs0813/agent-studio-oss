// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ManagedAgentAccessSnapshot } from '../../../../shared/managed-agent-access-types'
import { ManagedAgentAccessPanel } from './ManagedAgentAccessPanel'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)
const access: ManagedAgentAccessSnapshot = {
  observedAt: '2026-10-04T00:00:00Z',
  roomAuthorityAvailable: false,
  agents: [
    {
      agentId: 'agent-a',
      capabilities: null,
      workspace: {
        id: 'repo-a::/work/app',
        path: '/work/app',
        hostId: 'ssh:box',
        project: { id: 'project-a', displayName: 'Execution project', hostSetupId: 'setup-a' }
      },
      rooms: []
    }
  ]
}

describe('execution project facts in the existing permissions panel', () => {
  it.each([
    ['member', 'Project member; other execution and business rules still apply'],
    [
      'not-member',
      'Not a project member; select this project in the Agent profile before dispatch'
    ],
    ['not-project-scoped', 'Not a catalog project; existing workspace execution rules apply'],
    ['unconfirmed', 'Project membership cannot be confirmed; project dispatch is refused'],
    [undefined, 'This host does not report the project gate; enforcement is unconfirmed']
  ] as const)(
    'reports the actual target membership gate %s without implying a business grant',
    (projectMembership, text) => {
      render(
        <ManagedAgentAccessPanel
          agentId="agent-a"
          access={{
            ...access,
            agents: [
              {
                ...access.agents[0],
                workspace: { ...access.agents[0].workspace!, projectMembership }
              }
            ]
          }}
          loading={false}
          onRefresh={() => {}}
        />
      )
      expect(screen.getByText(text)).toBeTruthy()
    }
  )
  it('labels the actual project without offering an access grant or treating it as a profile', () => {
    const { container } = render(
      <ManagedAgentAccessPanel
        agentId="agent-a"
        access={access}
        loading={false}
        onRefresh={() => {}}
      />
    )
    expect(screen.getByText('Execution workspace project (not an access grant)')).toBeTruthy()
    expect(screen.getByText('Execution project · project-a')).toBeTruthy()
    expect(screen.getByText('ssh:box')).toBeTruthy()
    expect(container.querySelector('input, select, textarea')).toBeNull()
  })
  it.each([undefined, null])(
    'keeps old-host or unmapped project facts unconfirmed: %s',
    (project) => {
      const { container } = render(
        <ManagedAgentAccessPanel
          agentId="agent-a"
          access={{
            ...access,
            agents: [
              {
                ...access.agents[0],
                workspace: { ...access.agents[0].workspace!, project }
              }
            ]
          }}
          loading={false}
          onRefresh={() => {}}
        />
      )
      expect(container.querySelector('[data-agent-workspace-project]')?.textContent).toBe(
        'Not confirmed'
      )
      expect(screen.queryByText('Execution project · project-a')).toBeNull()
    }
  )
})
