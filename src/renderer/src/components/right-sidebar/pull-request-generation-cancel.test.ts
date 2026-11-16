import { describe, expect, it, vi } from 'vitest'
import type {
  PullRequestGenerationRecord,
  PullRequestGenerationSlice
} from '@/store/slices/pull-request-generation'
import { cancelPullRequestGenerationRecord } from './pull-request-generation-cancel'

const runtime = vi.hoisted(() => ({ cancel: vi.fn() }))
vi.mock('@/runtime/runtime-git-client', () => ({
  cancelRuntimeGeneratePullRequestFields: runtime.cancel
}))

function record(requestId: number): PullRequestGenerationRecord {
  return {
    context: {
      requestId,
      worktreeId: 'owner',
      worktreePath: '/owner',
      repoId: 'repo',
      branch: 'feature',
      connectionId: 'ssh-owner',
      runtimeTargetSettings: { activeRuntimeEnvironmentId: 'runtime-owner' }
    },
    seed: { base: 'main', title: '', body: '', draft: false },
    seedFieldRevisions: { base: 0, title: 0, body: 0, draft: 0 },
    requiresPushBeforeCreate: true,
    status: 'running',
    result: null,
    error: null,
    hydrated: false
  }
}

describe('PR generation cancellation', () => {
  it.each([false, true])(
    'keeps failure on its original request, replacement=%s',
    async (replace) => {
      const original = record(7)
      let current: PullRequestGenerationRecord | null = original
      let reject!: (error: Error) => void
      runtime.cancel.mockReturnValueOnce(new Promise<void>((_, fail) => (reject = fail)))
      const update: PullRequestGenerationSlice['updatePullRequestGenerationRecord'] = (
        _,
        updater
      ) => {
        current = updater(current) ?? current
      }
      const pending = cancelPullRequestGenerationRecord('key', original, update)
      expect(current?.status).toBe('canceled')
      expect(current?.requiresPushBeforeCreate).toBe(true)
      expect(runtime.cancel).toHaveBeenLastCalledWith({
        settings: original.context.runtimeTargetSettings,
        worktreeId: 'owner',
        worktreePath: '/owner',
        connectionId: 'ssh-owner'
      })
      if (replace) {
        current = record(8)
      }
      reject(new Error('stop rejected'))
      await pending
      expect(current?.status).toBe(replace ? 'running' : 'failed')
      expect(current?.error).toBe(replace ? null : 'stop rejected')
    }
  )
})
