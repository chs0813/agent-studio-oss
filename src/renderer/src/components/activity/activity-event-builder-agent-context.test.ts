import { describe, expect, it, vi } from 'vitest'
import type { AgentStatusEntry } from '../../../../shared/agent-status-types'
import type { Tab } from '../../../../shared/tab-types'
import {
  makeRepo,
  makeWorkingEntryWithoutHistory,
  makeWorktree,
  PANE_KEY
} from './ActivityPrototypePage-test-fixtures'
import { buildActivityEvents } from './activity-event-builder'

function build(args: {
  entry: AgentStatusEntry
  unifiedTabs?: Tab[]
}): ReturnType<typeof buildActivityEvents> {
  const repo = makeRepo()
  const worktree = makeWorktree()
  return buildActivityEvents({
    agentStatusByPaneKey: { [PANE_KEY]: args.entry },
    retainedAgentsByPaneKey: {},
    tabsByWorktree: { [worktree.id]: [] },
    unifiedTabsByWorktree: { [worktree.id]: args.unifiedTabs ?? [] },
    worktreeMap: new Map([[worktree.id, worktree]]),
    repoMap: new Map([[repo.id, repo]]),
    acknowledgedAgentsByPaneKey: {},
    now: 3_000
  })
}

describe('activity event agent contexts', () => {
  it('uses direct worktree attribution before an agent tab reaches the renderer', () => {
    const result = build({
      entry: {
        ...makeWorkingEntryWithoutHistory(),
        worktreeId: 'wt-1'
      }
    })

    expect(result.liveAgentByPaneKey[PANE_KEY]).toMatchObject({
      state: 'working',
      worktree: { id: 'wt-1' },
      tab: { id: 'tab-1', worktreeId: 'wt-1', ptyId: null }
    })
  })

  it('preserves an early worktree-attributed SSH owner before its tab arrives', () => {
    const localRepo = makeRepo()
    const remoteRepo = {
      ...makeRepo(),
      connectionId: 'builder',
      displayName: 'SSH repo'
    }
    const localWorktree = makeWorktree()
    const remoteWorktree = {
      ...makeWorktree(),
      hostId: 'ssh:builder' as const,
      displayName: 'SSH worktree'
    }
    const resolveWorktree = vi.fn((_worktreeId, executionHostId) =>
      executionHostId === 'ssh:builder' ? remoteWorktree : localWorktree
    )

    const result = buildActivityEvents({
      agentStatusByPaneKey: {
        [PANE_KEY]: {
          ...makeWorkingEntryWithoutHistory(),
          worktreeId: 'wt-1',
          connectionId: 'builder'
        }
      },
      retainedAgentsByPaneKey: {},
      tabsByWorktree: { [localWorktree.id]: [] },
      worktreeMap: new Map([[localWorktree.id, localWorktree]]),
      repoMap: new Map([[localRepo.id, localRepo]]),
      repos: [localRepo, remoteRepo],
      resolveWorktree,
      acknowledgedAgentsByPaneKey: {},
      now: 3_000
    })

    expect(resolveWorktree).toHaveBeenCalledWith('wt-1', 'ssh:builder')
    expect(result.liveAgentByPaneKey[PANE_KEY]?.worktree).toBe(remoteWorktree)
    expect(result.liveAgentByPaneKey[PANE_KEY]?.repo).toBe(remoteRepo)
  })
})
