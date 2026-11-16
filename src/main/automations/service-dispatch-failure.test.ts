import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeAppEnvironment } from '../../../config/scripts/vitest-host-ports-setup'
import { makeAutomationServiceTestRepo as makeRepo } from './automation-service-test-repo'
import { AutomationService } from './service'

const testState = { dir: '' }

vi.mock('electron', () => ({
  app: {
    getPath: () => testState.dir
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

async function createStore() {
  vi.resetModules()
  installFakeAppEnvironment({ getPath: () => testState.dir })
  const { Store, initDataPath } = await import('../persistence')
  initDataPath()
  return new Store()
}

describe('AutomationService dispatch failure', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-automations-dispatch-failure-test-'))
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  // A send failure must not leave a dispatching run beside a bogus skipped-unavailable row.
  it('marks the run dispatch_failed when the renderer send throws', async () => {
    vi.setSystemTime(new Date('2026-05-13T08:59:00Z'))
    const store = await createStore()
    store.addRepo(makeRepo())
    const automation = store.createAutomation({
      name: 'Renderer gone',
      prompt: 'Check the repo',
      agentId: 'claude',
      projectId: 'r1',
      workspaceMode: 'existing',
      workspaceId: 'wt1',
      timezone: 'UTC',
      rrule: '0 9 * * *',
      dtstart: new Date('2026-05-12T00:00:00Z').getTime()
    })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    logged.mockClear()

    vi.setSystemTime(new Date('2026-05-13T09:01:00Z'))
    const send = vi.fn(() => {
      throw new Error('renderer is gone')
    })
    const service = new AutomationService(store, { tickMs: 60_000 })
    service.setWebContents({ isDestroyed: () => false, send })

    service.start()
    service.setRendererReady()
    await vi.waitFor(() => expect(send).toHaveBeenCalled())
    service.stop()

    const runs = store.listAutomationRuns(automation.id)
    expect(runs).toHaveLength(1)
    expect(runs[0]?.status).toBe('dispatch_failed')
    expect(runs[0]?.error).toBe('renderer is gone')
    expect(logged).not.toHaveBeenCalled()
  })
})
