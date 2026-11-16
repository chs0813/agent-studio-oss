import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createGlobalSettingsFixture } from '../../shared/global-settings-test-fixture'
import { createEaselContentOperations } from './easel-content-operations'
import { createEaselStudioDoctorReader } from './easel-studio-doctor-runtime'

it.skipIf(process.env.ORCA_EASEL_DOCTOR_SMOKE !== '1')(
  'runs selected Python through the public facade without initializing services or writing workspace data',
  async () => {
    const workspace = await realpath(await mkdtemp(join(tmpdir(), 'easel-doctor-facade-')))
    const existingQueue = vi.fn(() => undefined)
    const existingN8n = vi.fn(() => undefined)
    const detectCli = vi.fn()
    const operations = createEaselContentOperations({
      bundleRoot: resolve('resources/plugins/launch/agent-studio.easel'),
      python:
        process.env.ORCA_MEDIA_PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'),
      resolveContext: async () => ({ path: workspace, executionHostId: 'local' }),
      chooseFiles: async () => [],
      readStudioDoctor: createEaselStudioDoctorReader({
        getSettings: () => createGlobalSettingsFixture(),
        graphReady: () => true,
        hookListener: () => true,
        hookStatuses: () => [],
        worktreeIds: async () => [],
        existingQueue,
        existingN8n,
        detectCli
      })
    })
    try {
      const result = await operations.execute({ operation: 'environment.doctor', systems: [] })
      expect(result.value).toMatchObject({
        kind: 'environment_doctor',
        status: 'passed',
        taskExecutionVerified: false
      })
      if (result.value.kind !== 'environment_doctor') {
        throw new Error('Doctor result missing')
      }
      expect(result.value.checks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'media.python', status: 'passed' }),
          expect.objectContaining({ id: 'media.python-venv', status: 'passed' }),
          expect.objectContaining({ id: 'studio.native-queue', status: 'on_demand' }),
          expect.objectContaining({ id: 'studio.n8n-callback', status: 'skipped' })
        ])
      )
      expect(result.sourceHashes['easel/commands/doctor.py']).toMatch(/^[a-f0-9]{64}$/)
      expect(existingQueue).toHaveBeenCalledTimes(1)
      expect(existingN8n).toHaveBeenCalledTimes(1)
      expect(detectCli).not.toHaveBeenCalled()
      expect(await readdir(workspace)).toEqual([])
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  }
)
