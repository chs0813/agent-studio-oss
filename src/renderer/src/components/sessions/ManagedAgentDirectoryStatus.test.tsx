// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DashboardAgentRow } from '@/components/dashboard/useDashboardData'
import { useWorktreeAgentRows } from '@/components/sidebar/useWorktreeAgentRows'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { ManagedAgentDirectoryStatus } from './ManagedAgentDirectoryStatus'
import { selectDirectoryAgentStatus } from './managed-agent-directory-status'

vi.mock('@/components/sidebar/useWorktreeAgentRows', () => ({
  useWorktreeAgentRows: vi.fn(() => [])
}))
const instance: ManagedAgentInstance = {
  id: 'a',
  displayName: '林舟',
  system: 'codex',
  workspaceId: 'execution-workspace',
  workspacePath: null,
  createdAt: '2026-10-03T00:00:00Z',
  lastOpenedAt: null,
  tabId: 'native-tab',
  providerSession: { key: 'session_id', id: 'session-a' }
}
function row(state: DashboardAgentRow['state']): DashboardAgentRow {
  return {
    paneKey: 'native-tab:pane',
    agentType: 'codex',
    rowSource: 'live',
    state,
    startedAt: 1,
    tab: {
      id: 'native-tab',
      ptyId: null,
      worktreeId: 'execution-workspace',
      title: 'Codex',
      customTitle: null,
      color: null,
      sortOrder: 0,
      createdAt: 1
    },
    entry: {
      paneKey: 'native-tab:pane',
      state: 'working',
      agentType: 'codex',
      prompt: '',
      updatedAt: 1,
      stateStartedAt: 1,
      stateHistory: [],
      providerSession: instance.providerSession
    }
  }
}
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('directory reads existing host-owned row presentation', () => {
  it('keeps unconfirmed, title-derived, missing, wrong-session and ambiguous rows unverified', () => {
    expect(selectDirectoryAgentStatus({ ...instance, tabId: null }, [row('working')]).kind).toBe(
      'unknown'
    )
    expect(selectDirectoryAgentStatus(instance, [row('working'), row('done')]).kind).toBe(
      'ambiguous'
    )
    const wrong = row('working')
    wrong.entry.providerSession = { key: 'session_id', id: 'other-session' }
    expect(selectDirectoryAgentStatus(instance, [wrong]).kind).toBe('unknown')
    const wrongWorkspace = row('working')
    wrongWorkspace.tab.worktreeId = 'other-host-workspace'
    expect(selectDirectoryAgentStatus(instance, [wrongWorkspace]).kind).toBe('unknown')
    const wrongAgent = row('working')
    wrongAgent.tab.managedAgentId = 'other-agent'
    expect(selectDirectoryAgentStatus(instance, [wrongAgent]).kind).toBe('unknown')
    const restored = row('idle')
    restored.entry.restoredUnconfirmed = true
    expect(selectDirectoryAgentStatus(instance, [restored]).kind).toBe('unknown')
    const title = row('working')
    title.entry.observation = {
      origin: 'title',
      authorityId: 'renderer-title-projection',
      incarnation: 0,
      revision: 1,
      observedAt: 1,
      kind: 'snapshot'
    }
    expect(selectDirectoryAgentStatus(instance, [title]).kind).toBe('unknown')
  })

  it('shows authoritative working and unverifiable without claiming remote exit', () => {
    vi.mocked(useWorktreeAgentRows).mockReturnValue([row('working')])
    const view = render(<ManagedAgentDirectoryStatus instance={instance} />)
    expect(screen.getByText('Working')).not.toBeNull()
    expect(useWorktreeAgentRows).toHaveBeenCalledWith('execution-workspace', true)
    vi.mocked(useWorktreeAgentRows).mockReturnValue([row('unverifiable')])
    view.rerender(<ManagedAgentDirectoryStatus instance={instance} />)
    expect(screen.getByText('No recent update')).not.toBeNull()
    expect(screen.queryByText('Done')).toBeNull()
  })
})
