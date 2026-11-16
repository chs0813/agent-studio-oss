import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/constants'
import { makeRepo } from '../../persistence-test-harness'
import { createAutomation } from '../scheduling-automations/automation-definition-operations'

vi.mock('electron', () => ({
  app: {
    getPath: () => tmpdir(),
    getName: () => 'studio-test',
    getVersion: () => '0.0.0-test',
    isPackaged: false,
    on: () => {},
    whenReady: () => Promise.resolve()
  },
  safeStorage: { isEncryptionAvailable: () => false },
  ipcMain: { on: () => {}, handle: () => {} },
  BrowserWindow: { getAllWindows: () => [] }
}))

const { Store } = await import('./store')
afterEach(() => vi.useRealTimers())

it('persists only the invalid original nextRun correction and reads it unchanged on restart', () => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.parse('2026-11-01T12:00:00Z'))
  const directory = mkdtempSync(join(tmpdir(), 'studio-automation-zone-'))
  const dataFile = join(directory, 'state.json')
  const state = getDefaultPersistedState(directory)
  state.repos = [makeRepo({ id: 'repo' })]
  const automation = createAutomation(
    { state, storageAuthority: 'desktop', flush: () => {}, recordCreated: () => {} },
    {
      name: 'Original schedule',
      agentId: 'codex',
      prompt: '',
      projectId: 'repo',
      workspaceMode: 'new_per_run',
      timezone: 'UTC',
      rrule: '30 9 * * 1-5',
      dtstart: Date.parse('2026-01-01T00:00:00Z')
    }
  )
  automation.timezone = 'Asia/Taipei'
  writeFileSync(dataFile, JSON.stringify(state))
  vi.setSystemTime(Date.parse('2026-11-04T12:00:00Z'))
  const first = new Store({ dataFile })
  expect(first.listAutomations()[0].nextRunAt).toBe(Date.parse('2026-11-02T01:30:00Z'))
  first.flush()
  const persisted = readFileSync(dataFile, 'utf8')
  const second = new Store({ dataFile })
  expect(second.listAutomations()[0]).toEqual(first.listAutomations()[0])
  second.flush()
  expect(readFileSync(dataFile, 'utf8')).toBe(persisted)
})
