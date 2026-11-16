import { describe, expect, it } from 'vitest'
import type { WorkspaceSessionState } from '../../shared/workspace-session-state-types'
import { rebaseWorkspaceSessionTerminalMembership } from '../runtime/workspace-session-terminal-membership-authority'
import { retireIdleChatTabs } from './retire-idle-chat-tabs'

const WT = 'folder:ws-1'

function chatTab(id: string, viewMode: 'chat' | 'terminal' = 'chat') {
  return {
    id,
    ptyId: null,
    worktreeId: WT,
    title: id,
    customTitle: null,
    color: null,
    sortOrder: 0,
    createdAt: 0,
    viewMode
  }
}

function session(): WorkspaceSessionState {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields retirement reads are populated.
  return {
    activeRepoId: null,
    activeWorktreeId: WT,
    activeTabId: 'with-layout',
    tabsByWorktree: {
      [WT]: [chatTab('with-layout'), chatTab('bare'), chatTab('shell', 'terminal')]
    },
    terminalLayoutsByTabId: {
      'with-layout': {
        root: { type: 'leaf', leafId: 'leaf-1' },
        activeLeafId: 'leaf-1',
        expandedLeafId: null,
        ptyIdsByLeafId: { 'leaf-1': 'pty-old' }
      }
    },
    activeTabIdByWorktree: { [WT]: 'with-layout' },
    terminalTopologyRevisionByRepoId: { [WT]: 3 }
  } as unknown as WorkspaceSessionState
}

describe('retireIdleChatTabs', () => {
  it('removes chat tabs with and without panes and advances the membership revision', () => {
    const next = retireIdleChatTabs(session(), [
      { worktreeId: WT, tabId: 'with-layout' },
      { worktreeId: WT, tabId: 'bare' },
      { worktreeId: WT, tabId: 'shell' }
    ])
    // A terminal-view tab is never touched, even when asked.
    expect(next.tabsByWorktree[WT]?.map((tab) => tab.id)).toEqual(['shell'])
    expect(next.terminalLayoutsByTabId['with-layout']).toBeUndefined()
    expect(next.activeTabIdByWorktree?.[WT]).toBe('shell')
    expect(next.terminalTopologyRevisionByRepoId?.[WT]).toBeGreaterThan(3)
  })

  it('stays removed when a later renderer write still lists the tab', () => {
    const retired = retireIdleChatTabs(session(), [{ worktreeId: WT, tabId: 'bare' }])
    const { terminalTopologyRevisionByRepoId: _hostOwned, ...stale } = session()
    const merged = rebaseWorkspaceSessionTerminalMembership(stale, retired)
    expect(merged.tabsByWorktree[WT]?.map((tab) => tab.id)).not.toContain('bare')
  })
})
