import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { OrchestrationDb } from '../../src/main/runtime/orchestration/db'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import {
  getSecretStore,
  setSecretStore,
  _resetSecretStoreForTests
} from '../../src/shared/secret-store'
import { createN8nReviewCanaryExecution } from './n8n-review-canary-execution'
import { reviewCanaryEphemeralSecrets } from './review-canary-ephemeral-secrets'

const service = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), revoke: vi.fn() }))
vi.mock('./n8n-approval-test-runtime.mjs', () => ({
  prepareApprovalRuntime: async () => ({ baseUrl: 'http://127.0.0.1:45678', ...service })
}))
vi.mock('./n8n-public-api-test-owner.mjs', () => ({
  createIsolatedN8nApiKey: async () => ({ apiKey: 'private-fixture-token', revoke: service.revoke })
}))
let directory: string
let kernel: CollaborationKernelRepository
let db: OrchestrationDb
let close: (() => Promise<void>) | undefined
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'n8n-review-composition-'))
  kernel = new CollaborationKernelRepository(':memory:')
  db = new OrchestrationDb(':memory:')
  vi.resetAllMocks()
  service.start.mockResolvedValue(undefined)
  service.stop.mockResolvedValue(undefined)
  service.revoke.mockResolvedValue(undefined)
  _resetSecretStoreForTests()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string | URL | Request) =>
      Response.json({
        data: String(url).includes('/tags')
          ? [{ id: 'original-marker', name: 'Agent Studio engine' }]
          : [],
        nextCursor: null
      })
    )
  )
})
afterEach(async () => {
  await close?.()
  close = undefined
  kernel.close()
  db.close()
  _resetSecretStoreForTests()
  vi.unstubAllGlobals()
  rmSync(directory, { recursive: true, force: true })
})
function input() {
  const agents = { getManagedAgentInstances: () => [] }
  return {
    directory,
    kernel,
    orchestrationDb: db,
    agents,
    adapters: new Map(),
    dataPlane: new WorkflowDataPlane({ repository: kernel, agents }),
    onEvidence: vi.fn()
  }
}

it('uses production transport and rejects unsigned output; closes each owned resource once', async () => {
  const execution = await createN8nReviewCanaryExecution(input())
  close = execution.close
  expect(() => execution.executionArtifacts?.read('absent-run', 'executor')).toThrow(
    'canary_n8n_output_unverifiable'
  )
  const history = readFileSync(
    join(directory, 'integrations/n8n-engine/identity-history.json'),
    'utf8'
  )
  expect(history).toContain('n8n-tag:original-marker')
  expect(history).not.toContain('private-fixture-token')
  await execution.close()
  await execution.close()
  expect(service.revoke).toHaveBeenCalledTimes(1)
  expect(service.stop).toHaveBeenCalledTimes(1)
})

it('cleans a failed API probe without starting a provider or registering an execution', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 403 }))
  await expect(createN8nReviewCanaryExecution(input())).rejects.toThrow('n8n_engine_http_403')
  expect(kernel.listN8nReviewLaunches()).toEqual([])
  expect(service.revoke).toHaveBeenCalledTimes(1)
  expect(service.stop).toHaveBeenCalledTimes(1)
})

it('preserves a previously installed host secret owner after startup failure', async () => {
  const secrets = reviewCanaryEphemeralSecrets()
  setSecretStore(secrets)
  service.start.mockRejectedValueOnce(new Error('fixture_start_failed'))
  await expect(createN8nReviewCanaryExecution(input())).rejects.toThrow('fixture_start_failed')
  expect(getSecretStore()).toBe(secrets)
  expect(service.revoke).not.toHaveBeenCalled()
  expect(service.stop).toHaveBeenCalledTimes(1)
})

it('authenticates disposable sealed credentials and rejects modified ciphertext', () => {
  const store = reviewCanaryEphemeralSecrets()
  const sealed = store.encryptString('temporary-api-key')
  expect(sealed.includes(Buffer.from('temporary-api-key'))).toBe(false)
  expect(store.decryptString(sealed)).toBe('temporary-api-key')
  sealed[28] ^= 1
  expect(() => store.decryptString(sealed)).toThrow()
})
