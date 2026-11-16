// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { UnifiedSessionEntry } from './types'
import SessionListItem from './SessionListItem'

afterEach(cleanup)

function entry(overrides: Partial<UnifiedSessionEntry>): UnifiedSessionEntry {
  return {
    id: 'studio-session-1',
    source: 'runtime',
    system: 'codex',
    sessionId: 'provider-session-1',
    runId: null,
    title: 'Historical Codex session',
    cwd: null,
    branch: null,
    model: null,
    createdAt: '2026-09-06T00:00:00.000Z',
    modifiedAt: '2026-09-06T00:00:00.000Z',
    messageCount: 1,
    totalTokens: 0,
    resumability: 'resumable',
    running: false,
    canResume: true,
    canFocus: false,
    focusSource: 'archived',
    paneKey: null,
    tabId: null,
    pinned: false,
    sourcePath: null,
    transport: null,
    ...overrides
  }
}

describe('SessionListItem read-only focus contract', () => {
  it('does not make a resumable history row actionable without a live pane mapping', () => {
    const onFocus = vi.fn()
    const { container } = render(<SessionListItem entry={entry({})} onFocus={onFocus} />)

    fireEvent.click(container.firstElementChild!)

    expect(onFocus).not.toHaveBeenCalled()
    expect(container.firstElementChild?.getAttribute('role')).toBeNull()
    expect(screen.getByText(/history only|仅历史/i)).toBeTruthy()
  })

  it('focuses an existing live pane without exposing a launch or resume action', () => {
    const onFocus = vi.fn()
    render(
      <SessionListItem
        entry={entry({ canFocus: true, focusSource: 'running', paneKey: 'tab:leaf' })}
        onFocus={onFocus}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /open session|打开会话/i }))

    expect(onFocus).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/^resume$|^恢复$/i)).toBeNull()
  })
})
