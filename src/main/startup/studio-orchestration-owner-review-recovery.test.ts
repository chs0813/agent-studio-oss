import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { OrchestrationDb } from '../runtime/orchestration/db'
import { nativeFixture } from '../workflow/workflow-review-intent-native.fixture'
import { createStudioOrchestrationOwnerSlot } from './studio-orchestration-owner'

const directories: string[] = []
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

/**
 * Seeds a real process-owner data root, finishes one authenticated review round through the
 * native authority, then releases both handles as a crash would. The next owner acquisition is
 * the production startup path: same SQLite files, same composition, no provider send.
 */
async function seedCompletedRoundWithoutContract() {
  const directory = mkdtempSync(join(tmpdir(), 'owner-review-recovery-'))
  directories.push(directory)
  const dbPath = join(directory, 'orchestration.sqlite')
  const kernelPath = join(directory, 'collaboration-kernel.sqlite')
  const f = nativeFixture(undefined, dbPath, kernelPath)
  f.dispatcher.prepare(f.f.intent)
  const { workflowRunId } = await f.dispatcher.dispatch(f.f.call)
  await vi.waitFor(() => expect(f.authority.get(workflowRunId)?.status).toBe('completed'))
  expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
  const agents = f.f.agents
  f.db.close()
  f.f.closeKernel()
  return { directory, agents, workflowRunId }
}

describe('Studio owner review promotion recovery', () => {
  it('promotes the completed round when a new owner starts, without resending a turn', async () => {
    const seeded = await seedCompletedRoundWithoutContract()
    const orchestrationDb = new OrchestrationDb(join(seeded.directory, 'orchestration.sqlite'))
    const slot = createStudioOrchestrationOwnerSlot()
    let owner: ReturnType<typeof slot.acquire> = null
    try {
      owner = slot.acquire({
        userDataPath: seeded.directory,
        store: { getManagedAgentInstances: () => seeded.agents },
        runtime: { getOrchestrationDb: () => orchestrationDb }
      })

      expect(owner).not.toBeNull()
      // The startup sweep is the only thing that may have written this contract.
      const contract = owner!.collaborationKernel.repository.getWorkflowReviewContract('contract')
      expect(contract?.status).toBe('accepted')
      expect(contract?.workflowRunId).toBe(seeded.workflowRunId)
      expect(contract?.deliveryRefId).toBeUndefined()
      // Restart reconciliation must not have failed or resent a completed run.
      expect(owner!.restartReconciliation.failedWorkflowRunIds).not.toContain(seeded.workflowRunId)
    } finally {
      await owner?.ensureRoomV2()?.close()
      owner?.collaborationKernel.close()
      orchestrationDb.close()
    }
  })

  it('recovers again through exact replay rather than a second write', async () => {
    const seeded = await seedCompletedRoundWithoutContract()
    for (let restart = 0; restart < 2; restart += 1) {
      const orchestrationDb = new OrchestrationDb(join(seeded.directory, 'orchestration.sqlite'))
      const slot = createStudioOrchestrationOwnerSlot()
      const owner = slot.acquire({
        userDataPath: seeded.directory,
        store: { getManagedAgentInstances: () => seeded.agents },
        runtime: { getOrchestrationDb: () => orchestrationDb }
      })
      const contracts = owner!.collaborationKernel.repository.listWorkflowReviewContracts()
      expect(contracts).toHaveLength(1)
      expect(contracts[0]?.status).toBe('accepted')
      expect(owner!.reviewIntents.promote('intent').replayed).toBe(true)
      await owner?.ensureRoomV2()?.close()
      owner?.collaborationKernel.close()
      orchestrationDb.close()
    }
  })
})
