import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/constants'
import { makeRepo } from '../../persistence-test-harness'
import { createAutomation } from './automation-definition-operations'
import { createAutomationRun } from './automation-run-operations'
import { migrateAutomationTimezones } from './automation-timezone-migration'

function fixture() {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse('2026-11-01T12:00:00Z'))
  const state = getDefaultPersistedState('/isolated-timezone-migration')
  state.repos = [makeRepo({ id: 'repo' })]
  const operations = {
    state,
    storageAuthority: 'desktop' as const,
    flush: vi.fn(),
    recordCreated: vi.fn(),
    recordManualRun: vi.fn(),
    getWorkspaceDisplayName: () => null
  }
  const automation = createAutomation(operations, {
    name: 'Old saved schedule',
    prompt: '',
    agentId: 'codex',
    projectId: 'repo',
    workspaceMode: 'new_per_run',
    timezone: 'UTC',
    rrule: '30 9 * * 1-5',
    dtstart: Date.parse('2026-01-01T00:00:00Z')
  })
  automation.timezone = 'Asia/Taipei'
  return { operations, state, automation }
}

describe('original saved automation timezone correction', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('preserves the first due since creation, not now, without rewriting original runs', () => {
    const f = fixture()
    vi.setSystemTime(Date.parse('2026-11-05T18:00:00Z'))
    const migrated = migrateAutomationTimezones(f.state)
    expect(migrated.changed).toBe(true)
    expect(migrated.automations[0].nextRunAt).toBe(Date.parse('2026-11-02T01:30:00Z'))
    expect(f.state.automationRuns).toEqual([])
    expect(f.automation.nextRunAt).toBe(Date.parse('2026-11-02T09:30:00Z'))
    expect(
      migrateAutomationTimezones({ ...f.state, automations: migrated.automations }).changed
    ).toBe(false)
  })

  it('uses the largest original scheduled occurrence and excludes manual/event facts', () => {
    const f = fixture()
    createAutomationRun(f.operations, f.automation, Date.parse('2026-11-03T09:30:00Z'))
    createAutomationRun(f.operations, f.automation, Date.parse('2026-11-02T09:30:00Z'))
    createAutomationRun(f.operations, f.automation, Date.parse('2026-11-06T09:30:00Z'), 'manual')
    createAutomationRun(f.operations, f.automation, Date.parse('2026-11-07T09:30:00Z'), 'event')
    const originalRuns = structuredClone(f.state.automationRuns)
    const migrated = migrateAutomationTimezones(f.state)
    expect(migrated.automations[0].nextRunAt).toBe(Date.parse('2026-11-04T01:30:00Z'))
    expect(f.state.automationRuns).toEqual(originalRuns)
  })

  it('leaves valid due and invalid configuration intact, reporting the latter', () => {
    const f = fixture()
    f.automation.nextRunAt = Date.parse('2026-11-02T01:30:00Z')
    expect(migrateAutomationTimezones(f.state).changed).toBe(false)
    f.automation.timezone = 'invalid/zone'
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(migrateAutomationTimezones(f.state).changed).toBe(false)
    expect(f.automation.timezone).toBe('invalid/zone')
    expect(warning).toHaveBeenCalledOnce()
  })
})
