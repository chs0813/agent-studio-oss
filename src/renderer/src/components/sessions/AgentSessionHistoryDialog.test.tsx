// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentSessionHistoryDialog } from './AgentSessionHistoryDialog'
import { agentSessionArchiveKey } from './agent-session-archive'
import type { AgentInstanceEntry } from './agent-instance-projection'
import type { UnifiedSessionEntry } from './types'

afterEach(cleanup)

const session: UnifiedSessionEntry = {
  id: 'row-one',
  source: 'aiVault',
  system: 'claude',
  sessionId: 'original-native-sid',
  runId: null,
  title: 'Original conversation',
  cwd: '/workspace',
  branch: null,
  model: null,
  createdAt: null,
  modifiedAt: null,
  messageCount: 2,
  totalTokens: 0,
  resumability: 'readonly',
  running: false,
  canResume: true,
  canFocus: false,
  focusSource: 'external_discovered',
  paneKey: null,
  tabId: null,
  pinned: false,
  sourcePath: null,
  transport: null,
  resume: null
}
const agent: AgentInstanceEntry = {
  id: 'claude:original-agent',
  system: 'claude',
  title: 'Existing Agent',
  status: 'history',
  running: false,
  canOpen: true,
  focusEntry: null,
  historyEntry: session,
  sessions: [session],
  sessionCount: 1,
  messageCount: 2,
  modifiedAt: null,
  cwd: '/workspace'
}

describe('original Agent history selection', () => {
  it('reveals original provider archives only with Show archived, without treating local restore as unarchive', () => {
    const archived: UnifiedSessionEntry = {
      ...session,
      system: 'codex',
      resume: {
        agent: 'codex',
        sessionId: session.sessionId,
        messageCount: 2,
        cwd: '/workspace',
        codexHome: null,
        executionHostId: 'local',
        resumeCommand: 'codex resume',
        filePath: '/home/ada/.codex/archived_sessions/rollout.jsonl',
        providerArchived: true
      }
    }
    const archivedAgent = {
      ...agent,
      system: 'codex' as const,
      sessions: [archived],
      historyEntry: archived
    }
    const toggle = vi.fn()
    const props = {
      agent: archivedAgent,
      selectedSessionId: null,
      archivedSessionIds: new Set<string>(),
      onOpenSession: vi.fn(),
      onToggleArchivedSession: toggle,
      onClose: vi.fn()
    }
    const { rerender } = render(<AgentSessionHistoryDialog {...props} showArchived={false} />)
    expect(screen.queryByRole('button', { name: /Original conversation/ })).toBeNull()
    rerender(<AgentSessionHistoryDialog {...props} showArchived />)
    expect(screen.getByText('Archived in original system')).toBeTruthy()
    // Archived in its own system counts as archived here too; the one action restores both.
    fireEvent.click(screen.getByRole('button', { name: /Restore conversation/ }))
    expect(toggle).toHaveBeenCalledWith(archived)
    rerender(
      <AgentSessionHistoryDialog
        {...props}
        archivedSessionIds={new Set([agentSessionArchiveKey(archived)])}
        showArchived
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Restore conversation/ }))
    expect(screen.getByText('Archived in original system')).toBeTruthy()
    expect(archived.resume?.providerArchived).toBe(true)
  })
  it('opens the exact existing session and closes only after the original open succeeds', async () => {
    const open = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const close = vi.fn()
    render(
      <AgentSessionHistoryDialog
        agent={agent}
        selectedSessionId={session.sessionId}
        archivedSessionIds={new Set()}
        showArchived={false}
        onOpenSession={open}
        onToggleArchivedSession={vi.fn()}
        onClose={close}
      />
    )
    const row = screen.getByRole('button', { name: 'Original conversation' })
    expect(row.getAttribute('data-agent-history-session')).toBe(session.sessionId)
    fireEvent.click(row)
    await waitFor(() => expect(open).toHaveBeenCalledWith(agent, session))
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(row)
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
  })

  it('uses the original local hide owner, and keeps hidden sessions selectable for restoration', () => {
    const toggle = vi.fn()
    const { rerender } = render(
      <AgentSessionHistoryDialog
        agent={agent}
        selectedSessionId={null}
        archivedSessionIds={new Set()}
        showArchived={false}
        onOpenSession={vi.fn()}
        onToggleArchivedSession={toggle}
        onClose={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Hide conversation/ }))
    expect(toggle).toHaveBeenCalledWith(session)
    rerender(
      <AgentSessionHistoryDialog
        agent={agent}
        selectedSessionId={null}
        archivedSessionIds={new Set([agentSessionArchiveKey(session)])}
        showArchived
        onOpenSession={vi.fn()}
        onToggleArchivedSession={toggle}
        onClose={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Original conversation' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Restore conversation/ })).toBeTruthy()
  })
})
