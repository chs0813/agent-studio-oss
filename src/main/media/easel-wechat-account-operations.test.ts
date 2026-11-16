import { beforeEach, expect, it, vi } from 'vitest'
import { runProcess } from '../../shared/child-process/run-process'
import { createEaselContentOperations } from './easel-content-operations'
import { createEaselWechatRuntimeEnvironment } from './easel-wechat-runtime-environment'

vi.mock('../../shared/child-process/run-process', () => ({ runProcess: vi.fn() }))
beforeEach(() => vi.mocked(runProcess).mockReset())
const result = {
  module: 'easel.content',
  workspace: { path: '/fixture', name: 'fixture' },
  sourceHashes: { 'persona.py': 'a'.repeat(64), 'templates.py': 'b'.repeat(64) },
  value: {
    kind: 'wechat_connection',
    platform: 'wechat-oa',
    configured: true,
    status: 'verified',
    message: 'API credentials verified',
    checkedAt: '2026-10-14T00:00:00Z'
  }
}

it.each([undefined, 'worktree-fixture'])(
  'routes the check to the selected local workspace %s with private process credentials',
  async (worktreeId) => {
    vi.mocked(runProcess).mockResolvedValue({
      code: 0,
      signal: null,
      stdout: JSON.stringify(result),
      stderr: '',
      timedOut: false
    })
    const service = createEaselContentOperations({
      bundleRoot: '/bundle',
      chooseFiles: async () => [],
      resolveContext: async () => ({ path: '/fixture', executionHostId: 'local', worktreeId }),
      resolveEnvironment: createEaselWechatRuntimeEnvironment({
        readSetting: () => 'wxFixture',
        readSecret: () => 'fixtureSecret',
        environment: {}
      })
    })
    const response = await service.execute({ operation: 'accounts.wechat.check' })
    expect(response.value).toEqual(result.value)
    expect(JSON.stringify(response)).not.toContain('fixtureSecret')
    expect(runProcess).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        input: '{"operation":"accounts.wechat.check"}',
        timeoutMs: 30_000,
        cwd: '/fixture',
        env: expect.objectContaining({
          WECHAT_APP_ID: 'wxFixture',
          WECHAT_APP_SECRET: 'fixtureSecret'
        })
      })
    )
  }
)

it('rejects an SSH check before reading credentials or falling back to a local process', async () => {
  const resolveEnvironment = vi.fn()
  const service = createEaselContentOperations({
    bundleRoot: '/bundle',
    chooseFiles: async () => [],
    resolveContext: async () => ({ path: '/remote', executionHostId: 'ssh:fixture' }),
    resolveEnvironment
  })
  await expect(service.execute({ operation: 'accounts.wechat.check' })).rejects.toThrow(
    'no local fallback'
  )
  expect(resolveEnvironment).not.toHaveBeenCalled()
  expect(runProcess).not.toHaveBeenCalled()
})
