import { describe, expect, it, vi } from 'vitest'
import {
  observeRuntimeWorktreeSetup,
  awaitRuntimeWorktreeSetupReady,
  type WorktreeSetupReadinessOwner
} from './runtime-worktree-setup-readiness'
import type { WorktreeSetupExecution } from '../../shared/worktree/setup-execution'

function fixture(saved?: WorktreeSetupExecution) {
  let execution = saved
  let complete!: (value: { exitCode: number | null }) => void
  const completion = new Promise<{ exitCode: number | null }>((resolve) => {
    complete = resolve
  })
  const wait = vi.fn(async () => completion)
  const owner: WorktreeSetupReadinessOwner = {
    read: () => execution,
    write: (_id, value) => {
      execution = value
    },
    wait
  }
  return { owner, wait, complete, read: () => execution }
}
const receipt = {
  requested: 'inherit' as const,
  hookFound: true,
  startupPolicy: 'wait-for-setup' as const,
  state: 'running' as const,
  terminalHandle: 'setup-one'
}

describe('original worktree setup readiness', () => {
  it('requires an actual exit code and preserves metadata write errors', async () => {
    const unknown = fixture({
      startupPolicy: 'wait-for-setup',
      state: 'live',
      terminalHandle: 'setup-one'
    })
    unknown.wait.mockResolvedValue({ exitCode: null })
    await expect(awaitRuntimeWorktreeSetupReady(unknown.owner, 'worktree')).rejects.toThrow(
      'worktree_setup_unverifiable'
    )
    expect(unknown.read()).toMatchObject({ state: 'exited', exitCode: null })
    const failedWrite = fixture({
      startupPolicy: 'wait-for-setup',
      state: 'live',
      terminalHandle: 'setup-one'
    })
    failedWrite.wait.mockResolvedValue({ exitCode: 0 })
    failedWrite.owner.write = () => {
      throw new Error('setup metadata write failed')
    }
    await expect(awaitRuntimeWorktreeSetupReady(failedWrite.owner, 'worktree')).rejects.toThrow(
      'setup metadata write failed'
    )
  })

  it('does not let an earlier setup overwrite the replacement terminal evidence', async () => {
    const f = fixture()
    observeRuntimeWorktreeSetup(f.owner, 'worktree', receipt, 'first-token')
    let finishReplacement!: (value: { exitCode: number | null }) => void
    f.wait.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishReplacement = resolve
        })
    )
    observeRuntimeWorktreeSetup(
      f.owner,
      'worktree',
      { ...receipt, terminalHandle: 'replacement' },
      'second-token'
    )
    expect(f.wait).toHaveBeenCalledTimes(2)
    const result = awaitRuntimeWorktreeSetupReady(f.owner, 'worktree')
    f.complete({ exitCode: 0 })
    await Promise.resolve()
    expect(f.read()).toMatchObject({ state: 'live', terminalHandle: 'replacement' })
    finishReplacement({ exitCode: 0 })
    await result
    expect(f.read()).toMatchObject({ state: 'exited', terminalHandle: 'replacement' })
  })

  it('gates on the original completion and persists its actual outcome', async () => {
    const f = fixture()
    observeRuntimeWorktreeSetup(f.owner, 'worktree', receipt, 'native-token')
    let ready = false
    const result = awaitRuntimeWorktreeSetupReady(f.owner, 'worktree').then(() => {
      ready = true
    })
    await Promise.resolve()
    expect(ready).toBe(false)
    expect(f.wait).toHaveBeenCalledTimes(1)
    f.complete({ exitCode: 0 })
    await result
    expect(f.read()).toMatchObject({ state: 'exited', exitCode: 0 })
  })
  it('uses durable completion after a lost response without launching setup again', async () => {
    const f = fixture({ startupPolicy: 'wait-for-setup', state: 'exited', exitCode: 0 })
    await awaitRuntimeWorktreeSetupReady(f.owner, 'worktree')
    expect(f.wait).not.toHaveBeenCalled()
    const failed = fixture({ startupPolicy: 'wait-for-setup', state: 'exited', exitCode: 2 })
    await expect(awaitRuntimeWorktreeSetupReady(failed.owner, 'worktree')).rejects.toThrow(
      'worktree_setup_failed'
    )
  })
  it('reattaches a recovered live receipt with its original terminal and completion token', async () => {
    const f = fixture({
      startupPolicy: 'wait-for-setup',
      state: 'live',
      terminalHandle: 'setup-one',
      completionToken: 'native-token'
    })
    const result = awaitRuntimeWorktreeSetupReady(f.owner, 'worktree')
    expect(f.wait).toHaveBeenCalledWith('setup-one', {
      completionToken: 'native-token',
      worktreeId: 'worktree'
    })
    f.complete({ exitCode: 0 })
    await result
    expect(f.read()?.state).toBe('exited')
  })
  it('does not equate lost terminal observation with completion', async () => {
    const f = fixture({
      startupPolicy: 'wait-for-setup',
      state: 'live',
      terminalHandle: 'setup-one'
    })
    f.wait.mockRejectedValue(new Error('terminal_handle_stale'))
    await expect(awaitRuntimeWorktreeSetupReady(f.owner, 'worktree')).rejects.toThrow(
      'worktree_setup_unverifiable'
    )
    expect(f.read()?.state).toBe('unverifiable')
    expect(f.read()?.exitCode).toBeUndefined()
  })
  it('does not gate start-immediately policy or nonconfigured setup', async () => {
    const f = fixture()
    observeRuntimeWorktreeSetup(f.owner, 'worktree', {
      ...receipt,
      hookFound: false,
      state: 'not_configured'
    })
    await awaitRuntimeWorktreeSetupReady(f.owner, 'worktree')
    const running = fixture({
      startupPolicy: 'start-immediately',
      state: 'live',
      terminalHandle: 'setup-one'
    })
    await awaitRuntimeWorktreeSetupReady(running.owner, 'worktree')
    expect(running.wait).not.toHaveBeenCalled()
  })
  it('a bounded observation timeout leaves setup live and completion continues to be recorded', async () => {
    vi.useFakeTimers()
    try {
      const f = fixture()
      observeRuntimeWorktreeSetup(f.owner, 'worktree', receipt)
      const pending = expect(
        awaitRuntimeWorktreeSetupReady(f.owner, 'worktree', 20)
      ).rejects.toThrow('worktree_setup_pending')
      await vi.advanceTimersByTimeAsync(20)
      await pending
      expect(f.read()?.state).toBe('live')
      f.complete({ exitCode: 0 })
      await awaitRuntimeWorktreeSetupReady(f.owner, 'worktree')
      expect(f.read()).toMatchObject({ state: 'exited', exitCode: 0 })
    } finally {
      vi.useRealTimers()
    }
  })
})
