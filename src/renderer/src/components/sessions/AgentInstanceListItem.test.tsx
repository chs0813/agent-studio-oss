// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentInstanceEntry } from './agent-instance-projection'
import { AgentInstanceListItem, agentInstanceSummary } from './AgentInstanceListItem'
import { setRendererUiLanguage } from '../../i18n/i18n'
import { TooltipProvider } from '@/components/ui/tooltip'

const entry: AgentInstanceEntry = {
  id: 'managed:claude-agent',
  system: 'claude',
  title: 'Claude · agent-studio-next',
  status: 'history',
  running: false,
  canOpen: true,
  focusEntry: null,
  historyEntry: null,
  sessions: [],
  sessionCount: 1,
  messageCount: 1,
  modifiedAt: '2026-08-22T00:00:00.000Z',
  cwd: '/Users/dev/claude-workspace/agent-studio-next'
}

beforeEach(async () => {
  await setRendererUiLanguage('zh')
})

afterEach(async () => {
  cleanup()
  await setRendererUiLanguage('en')
})

describe('AgentInstanceListItem', () => {
  it('offers a new chat for a discovered OpenClaw Agent without resumable history', () => {
    const onOpen = vi.fn()
    const discovered = {
      ...entry,
      id: 'openclaw:agent:jace',
      system: 'openclaw' as const,
      title: 'OpenClaw · jace',
      canOpen: false,
      historyEntry: null
    }
    render(<AgentInstanceListItem entry={discovered} onOpen={onOpen} />)
    const button = screen.getByRole('button', { name: `打开智能体：${discovered.title}` })
    expect(button).not.toHaveProperty('disabled', true)
    expect(screen.getByText(discovered.title)).toBeTruthy()
    expect(screen.queryByText('开始对话')).toBeNull()
    fireEvent.click(button)
    expect(onOpen).toHaveBeenCalledWith(discovered)
  })
  it('uses a native button so macOS accessibility Press invokes the open action', () => {
    const onOpen = vi.fn()
    render(<AgentInstanceListItem entry={entry} onOpen={onOpen} />)

    const button = screen.getByRole('button', { name: `打开智能体：${entry.title}` })
    expect(button.tagName).toBe('BUTTON')

    fireEvent.click(button)
    expect(onOpen).toHaveBeenCalledOnce()
    expect(onOpen).toHaveBeenCalledWith(entry)
  })

  it('exposes and styles the currently selected Agent row', () => {
    render(<AgentInstanceListItem entry={entry} onOpen={vi.fn()} selected />)

    const button = screen.getByRole('button', { name: `打开智能体：${entry.title}` })
    expect(button.getAttribute('aria-current')).toBe('true')
    expect(button.getAttribute('data-selected')).toBe('true')
    expect(button.className).toContain('bg-sidebar-accent')
  })

  it('shows live activity and clears the unread marker when selected', () => {
    const { container, rerender } = render(
      <AgentInstanceListItem entry={entry} onOpen={vi.fn()} activity="running" />,
      { wrapper: TooltipProvider }
    )
    const button = screen.getByRole('button', { name: `打开智能体：${entry.title}` })
    expect(button.getAttribute('data-activity')).toBe('running')
    // The Room list's identity square carries the live state as its status dot.
    expect(container.querySelector('[data-agent-instance] .rounded-full')).toBeTruthy()

    rerender(<AgentInstanceListItem entry={entry} onOpen={vi.fn()} activity="unread" />)
    expect(button.getAttribute('data-activity')).toBe('unread')
    expect(container.querySelector('.bg-blue-500')).toBeTruthy()

    rerender(<AgentInstanceListItem entry={entry} onOpen={vi.fn()} activity="unread" selected />)
    expect(button.getAttribute('data-activity')).toBe('idle')
    expect(container.querySelector('.bg-blue-500')).toBeNull()
  })
})

it('keeps the identity row to the Agent name instead of workspace and time metadata', () => {
  render(<AgentInstanceListItem entry={entry} onOpen={vi.fn()} />)
  expect(screen.getByText(entry.title)).toBeTruthy()
  expect(screen.queryByText(/agent-studio-next$/)).toBe(screen.getByText(entry.title))
  expect(screen.getByText('claude')).toBeTruthy()
})

it('takes the model from the newest scanned session when the chosen rows carry none', () => {
  const session = (model: string | null, modifiedAt: string) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the summary reads only model and modifiedAt.
    ({ model, modifiedAt }) as AgentInstanceEntry['sessions'][number]
  const withHistory = {
    ...entry,
    sessions: [
      session(null, '2026-08-23T00:00:00.000Z'),
      session('claude-sonnet-5-5', '2026-08-20T00:00:00.000Z'),
      session('claude-haiku-5-5', '2026-08-22T00:00:00.000Z')
    ]
  }
  expect(agentInstanceSummary(withHistory)).toBe('claude · claude-haiku-5-5')
})

it('marks a row whose Agent waits on an approval, in place of the unread dot', () => {
  const { container } = render(
    <AgentInstanceListItem entry={entry} onOpen={vi.fn()} activity="unread" awaitingApproval />,
    { wrapper: TooltipProvider }
  )
  const button = screen.getByRole('button', { name: `打开智能体：${entry.title}` })
  expect(button.getAttribute('data-awaiting-approval')).toBe('true')
  expect(container.querySelector('[data-pending-approval-badge]')).toBeTruthy()
  expect(container.querySelector('.bg-blue-500')).toBeNull()
})

it('spins while the Agent works anywhere, then shows the done mark in its place', () => {
  const { container, rerender } = render(
    <AgentInstanceListItem entry={entry} onOpen={vi.fn()} activity="idle" working completed />,
    { wrapper: TooltipProvider }
  )
  expect(container.querySelector('[data-agent-instance-running]')).toBeTruthy()
  expect(container.querySelector('[data-agent-instance-completed]')).toBeNull()
  rerender(<AgentInstanceListItem entry={entry} onOpen={vi.fn()} activity="idle" completed />)
  expect(container.querySelector('[data-agent-instance-running]')).toBeNull()
  expect(container.querySelector('[data-agent-instance-completed]')).toBeTruthy()
})
