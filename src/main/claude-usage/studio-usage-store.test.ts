import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { aggregateClaudeUsage } from './usage-aggregation'

const mocks = vi.hoisted(() => ({ directory: '', scan: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => mocks.directory } }))
vi.mock('./scanner', () => ({ scanClaudeUsageFiles: mocks.scan }))
import { ClaudeUsageStore, initClaudeUsagePath } from './store'

it('shares the existing scan throttle and publishes actual response models without changing tracking consent', async () => {
  mocks.directory = mkdtempSync(join(tmpdir(), 'studio-usage-store-'))
  initClaudeUsagePath()
  const aggregate = aggregateClaudeUsage([
    {
      sessionId: 's',
      timestamp: '2026-10-31T10:00:00Z',
      day: '2026-10-31',
      model: 'actual-response-model',
      cwd: null,
      gitBranch: null,
      projectKey: 'p',
      projectLabel: 'P',
      repoId: null,
      worktreeId: null,
      inputTokens: 1,
      outputTokens: 3,
      cacheReadTokens: 4,
      cacheWriteTokens: 5,
      cacheWrite1hTokens: 0
    }
  ])
  mocks.scan.mockResolvedValue({ ...aggregate, processedFiles: [] })
  const store = new ClaudeUsageStore({ getRepos: () => [], getAllWorktreeMeta: () => ({}) })
  const listener = vi.fn()
  const close = store.subscribe(listener)
  try {
    await store.refresh()
    expect(mocks.scan).not.toHaveBeenCalled()
    await store.setEnabled(true)
    await store.refresh()
    expect(store.getSessionModel('s')).toEqual({
      model: 'actual-response-model',
      reportedAt: '2026-10-31T10:00:00Z'
    })
    const calls = listener.mock.calls.length
    await store.refresh()
    expect(mocks.scan).toHaveBeenCalledOnce()
    expect(listener).toHaveBeenCalledTimes(calls)
    expect(
      store.getStudioUsage(
        [{ sessionId: 's', agentId: 'a', agentName: 'Agent', roomId: null, roomTitle: null }],
        'all'
      ).rows[0]
    ).toMatchObject({ responses: 1, model: 'actual-response-model', cacheReadTokens: 4 })
  } finally {
    close()
    await store.flush()
    rmSync(mocks.directory, { recursive: true, force: true })
  }
})
