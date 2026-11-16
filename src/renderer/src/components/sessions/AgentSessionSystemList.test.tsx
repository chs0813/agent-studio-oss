// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentSessionSystemList } from './AgentSessionSystemList'
import { AGENT_SESSION_SYSTEMS } from './agent-session-systems'

const completions = vi.hoisted(() => ({
  runningBySystem: new Map<string, number>(),
  runningAgentIds: new Set<string>(),
  finishedBySystem: new Map<string, number>(),
  unseenAgentIds: new Set<string>()
}))
vi.mock('./agent-session-completions', () => ({ useAgentSessionCompletions: () => completions }))

const spacing = { level1: 4, level2: 4, level3: 4 }

afterEach(cleanup)

describe('AgentSessionSystemList', () => {
  it('lets the original WorkBuddy system use the shared directory selection', () => {
    const onSelectSystem = vi.fn()
    render(
      <AgentSessionSystemList
        open
        selectedSystem="codex"
        onSelectSystem={onSelectSystem}
        spacing={spacing}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'WorkBuddy' }))
    expect(onSelectSystem).toHaveBeenCalledWith('workbuddy')
  })

  it('hides the system submenu when conversations is collapsed', () => {
    const { container } = render(
      <AgentSessionSystemList
        open={false}
        selectedSystem="codex"
        onSelectSystem={vi.fn()}
        spacing={spacing}
      />
    )
    expect(container.querySelector('[data-agent-session-system-list]')).toBeNull()
  })
})

it.each(AGENT_SESSION_SYSTEMS)('selects %s without nesting another Agent list', (system) => {
  const select = vi.fn()
  const { container } = render(
    <AgentSessionSystemList
      open
      selectedSystem={system}
      onSelectSystem={select}
      spacing={spacing}
    />
  )
  const row = container.querySelector(`[data-agent-session-system="${system}"]`)
  if (!row) {
    throw new Error('System navigation missing')
  }
  fireEvent.click(row)
  expect(select).toHaveBeenCalledWith(system)
  expect(row.getAttribute('aria-current')).toBe('true')
  expect(row.hasAttribute('aria-expanded')).toBe(false)
  expect(container.querySelector('[data-agent-session-system-agents]')).toBeNull()
})

it('shows a running dot and the unopened finished count on their own system', () => {
  completions.runningBySystem.set('codex', 1)
  completions.finishedBySystem.set('hermes', 2)
  const { container } = render(
    <AgentSessionSystemList
      open
      selectedSystem="codex"
      onSelectSystem={vi.fn()}
      spacing={spacing}
    />
  )
  expect(container.querySelectorAll('[data-agent-session-system-running]')).toHaveLength(1)
  const finished = container.querySelector('[data-agent-session-system-completed]')
  expect(finished?.textContent).toBe('2')
  expect(finished?.closest('button')?.textContent).toContain('Hermes')
  completions.runningBySystem.clear()
  completions.finishedBySystem.clear()
})
