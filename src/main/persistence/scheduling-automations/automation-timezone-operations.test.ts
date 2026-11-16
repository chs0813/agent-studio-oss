import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/constants'
import { makeRepo } from '../../persistence-test-harness'
import { createAutomation, updateAutomation } from './automation-definition-operations'
import {
  advanceAutomationNextRun,
  getLatestAutomationOccurrence
} from './automation-schedule-operations'

describe('original automation operations use the configured timezone', () => {
  afterEach(() => vi.useRealTimers())

  it('creates, reconfigures, advances and folds the same zoned schedule', () => {
    vi.useFakeTimers()
    const now = Date.parse('2026-11-01T12:00:00Z')
    vi.setSystemTime(now)
    const state = getDefaultPersistedState('/isolated-automation-timezone-test')
    state.repos = [makeRepo({ id: 'repo' })]
    const operations = {
      state,
      storageAuthority: 'desktop' as const,
      flush: vi.fn(),
      recordCreated: vi.fn()
    }
    const created = createAutomation(operations, {
      name: 'Taipei mornings',
      prompt: 'existing direct prompt',
      agentId: 'codex',
      projectId: 'repo',
      workspaceMode: 'new_per_run',
      timezone: 'Asia/Taipei',
      rrule: '30 9 * * 1-5',
      dtstart: now
    })
    expect(created.nextRunAt).toBe(Date.parse('2026-11-02T01:30:00Z'))
    const changed = updateAutomation(operations, created.id, { timezone: 'America/New_York' })
    expect(changed.nextRunAt).toBe(Date.parse('2026-11-02T14:30:00Z'))
    const foldedAt = Date.parse('2026-11-04T17:00:00Z')
    expect(getLatestAutomationOccurrence(changed, foldedAt)).toBe(
      Date.parse('2026-11-04T14:30:00Z')
    )
    const advanced = advanceAutomationNextRun(state, operations.flush, changed.id, foldedAt)
    expect(advanced.nextRunAt).toBe(Date.parse('2026-11-05T14:30:00Z'))
  })
})
