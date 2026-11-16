import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrcaRuntimeRpcServer } from '../runtime/runtime-rpc'
import { readRuntimeMetadata } from '../runtime/runtime-metadata'
import { sendRequest } from '../runtime/runtime-rpc-test-harness'
import { nativeFixture } from './workflow-review-intent-native.fixture'
import { certifyWorkflowReviewDelivery } from './workflow-review-delivery-certification'
import { createWorkflowReviewSourceReader } from './workflow-review-source-reader'

describe('live native review source through the authenticated runtime transport', () => {
  it('reads certified bytes, rejects authentication and drift, and resolves owner release per call', async () => {
    const userDataPath = mkdtempSync(join(tmpdir(), 'studio-source-rpc-'))
    const fixture = nativeFixture(undefined, ':memory:', ':memory:', 'draft.json')
    const agent = fixture.f.agents.find((item) => item.id === 'executor')
    if (!agent?.workspacePath) {
      throw new Error('Missing existing executor fixture workspace')
    }
    const artifactPath = join(agent.workspacePath, 'draft.json')
    const body = JSON.stringify(fixture.provider.draft)
    writeFileSync(artifactPath, body)
    const readRun = vi.fn((id: string) => fixture.authority.get(id))
    let ownerAvailable = true
    const read = vi.fn(
      createWorkflowReviewSourceReader(() =>
        ownerAvailable
          ? {
              collaborationKernel: { repository: fixture.f.kernel },
              reviewExecutionAuthority: { get: readRun },
              nativeWorkflowAuthority: { get: () => null }
            }
          : null
      )
    )
    const server = new OrcaRuntimeRpcServer({
      runtime: new OrcaRuntimeService(null),
      userDataPath,
      enableWebSocket: false,
      readStudioWorkflowReviewSource: read
    })
    try {
      fixture.dispatcher.prepare(fixture.f.intent)
      const dispatched = await fixture.dispatcher.dispatch(fixture.f.call)
      await vi.waitFor(() =>
        expect(fixture.authority.get(dispatched.workflowRunId)?.status).toBe('completed')
      )
      const accepted = fixture.dispatcher.promote(fixture.f.intent.intentId).contract
      expect(accepted.status).toBe('accepted')
      expect(
        certifyWorkflowReviewDelivery({
          kernel: fixture.f.kernel,
          contract: accepted,
          authority: fixture.authority
        }).certified
      ).toBe(true)
      const delivered = fixture.f.kernel.deliverWorkflowReview({
        contractId: accepted.contractId,
        actorId: accepted.participants.coordinator.actorId,
        idempotencyKey: 'source-rpc-fixture-delivery',
        refId: `workflow-delivery:${accepted.contractId}`,
        transitionedAt: fixture.f.now
      }).contract
      await server.start()
      const metadata = readRuntimeMetadata(userDataPath)
      const endpoint = metadata?.transports[0]?.endpoint
      if (!metadata || !endpoint) {
        throw new Error('Fixture server did not publish its transport')
      }
      const request = {
        id: 'accepted-source',
        method: 'studio.workflowReview.readAcceptedArtifact',
        params: { contractId: delivered.contractId }
      }
      expect(await sendRequest(endpoint, { ...request, authToken: 'wrong' })).toMatchObject({
        ok: false,
        error: { code: 'unauthorized' }
      })
      expect(read).not.toHaveBeenCalled()
      const readSource = () => sendRequest(endpoint, { ...request, authToken: metadata.authToken })
      expect(await readSource()).toMatchObject({
        ok: true,
        result: {
          ok: true,
          content: body,
          sha256: delivered.acceptedArtifact?.sha256,
          source: { contractId: delivered.contractId, workflowRunId: dispatched.workflowRunId }
        }
      })
      expect(readRun).toHaveBeenCalledWith(dispatched.workflowRunId)
      writeFileSync(artifactPath, 'changed')
      expect(await readSource()).toMatchObject({
        ok: true,
        result: { ok: false, reason: 'artifact_drifted' }
      })
      ownerAvailable = false
      expect(await readSource()).toMatchObject({
        ok: true,
        result: { ok: false, reason: 'studio_owner_unavailable' }
      })
    } finally {
      await server.stop()
      fixture.db.close()
      fixture.f.closeKernel()
      rmSync(userDataPath, { recursive: true, force: true })
    }
  }, 20000)
})
