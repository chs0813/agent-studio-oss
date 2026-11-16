import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from '../persistence'
import {
  createWorktreeSetupReadinessOwner,
  observeRuntimeWorktreeSetup,
  awaitRuntimeWorktreeSetupReady
} from './runtime-worktree-setup-readiness'

const stores: Store[] = []
const directories: string[] = []
afterEach(() => {
  for (const store of stores.splice(0)) {
    store.freezeWrites()
  }
  for (const dir of directories.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('setup uses original host-qualified worktree metadata', () => {
  it('reloads original evidence from disk and never takes the same locator from another host', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studio-setup-owner-'))
    directories.push(dir)
    const dataFile = join(dir, 'data.json')
    const original = new Store({ dataFile })
    stores.push(original)
    original.addRepo({
      id: 'repo',
      displayName: 'Setup test',
      badgeColor: '#777777',
      path: dir,
      addedAt: 1
    })
    const id = `repo::${join(dir, 'task')}`
    original.setWorktreeMetaForHost(id, 'ssh:other', {
      setupExecution: { startupPolicy: 'wait-for-setup', state: 'exited', exitCode: 0 }
    })
    original.setWorktreeMetaForHost(id, 'local', {
      setupExecution: { startupPolicy: 'wait-for-setup', state: 'unverifiable' }
    })
    expect(original.getWorktreeMetaForHost(id, 'local')?.setupExecution).toMatchObject({
      state: 'unverifiable'
    })
    original.flushOrThrow()
    const recovered = new Store({ dataFile })
    stores.push(recovered)
    const wait = vi.fn().mockResolvedValue({ exitCode: 0 })
    const owner = createWorktreeSetupReadinessOwner({
      store: () => recovered,
      wait,
      changed: vi.fn()
    })
    await expect(awaitRuntimeWorktreeSetupReady(owner, id)).rejects.toThrow(
      'worktree_setup_unverifiable'
    )
    expect(wait).not.toHaveBeenCalled()
    observeRuntimeWorktreeSetup(
      owner,
      id,
      {
        requested: 'inherit',
        hookFound: true,
        startupPolicy: 'wait-for-setup',
        state: 'running',
        terminalHandle: 'same-native-setup'
      },
      'persisted-native-token'
    )
    await awaitRuntimeWorktreeSetupReady(owner, id)
    recovered.flushOrThrow()
    const final = new Store({ dataFile })
    stores.push(final)
    const finalWait = vi.fn().mockResolvedValue({ exitCode: null })
    const finalOwner = createWorktreeSetupReadinessOwner({
      store: () => final,
      wait: finalWait,
      changed: vi.fn()
    })
    await awaitRuntimeWorktreeSetupReady(finalOwner, id)
    expect(finalWait).not.toHaveBeenCalled()
    expect(finalOwner.read(id)).toMatchObject({ state: 'exited', exitCode: 0 })
    expect(final.getWorktreeMetaForHost(id, 'ssh:other')?.setupExecution).toMatchObject({
      state: 'exited',
      exitCode: 0
    })
  })
})
