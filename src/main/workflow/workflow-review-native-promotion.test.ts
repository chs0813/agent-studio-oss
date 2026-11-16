import { realpathSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { nativeFixture } from './workflow-review-intent-native.fixture'
import { ArtifactRefSchema } from '../../shared/agent-studio/collaboration-kernel-types'
import { readWorkflowReviewDeliveryView } from './workflow-review-delivery-view-reader'

/** The pinned root is the accepting agent's CANONICAL workspace (realpath), matching the reader. */
function expectedRoot(f: ReturnType<typeof nativeFixture>): string {
  return realpathSync(f.f.agents.find((agent) => agent.id === 'executor')!.workspacePath!)
}

async function complete(f: ReturnType<typeof nativeFixture>) {
  f.dispatcher.prepare(f.f.intent)
  const { workflowRunId } = await f.dispatcher.dispatch(f.f.call)
  await vi.waitFor(() => expect(f.authority.get(workflowRunId)?.status).toBe('completed'))
  return workflowRunId
}

describe('main-owned native review promotion', () => {
  it('pins the file identity through the real promotion store and retains it after node replacement', async () => {
    const f = nativeFixture()
    try {
      const runId = await complete(f)
      const run = f.authority.get(runId)!
      const filePath = join(expectedRoot(f), 'accepted.json')
      const body = '{}'
      writeFileSync(filePath, body)
      const file = ArtifactRefSchema.parse({
        schemaVersion: 1,
        refId: 'accepted-file',
        kind: 'studio_file',
        scope: { kind: 'workflow', id: runId },
        uri: pathToFileURL(filePath).href,
        mediaType: 'application/json',
        sha256: `sha256:${createHash('sha256').update(body).digest('hex')}`
      })
      const nodes = run.nodes.map((node) =>
        node.nodeId === 'executor' ? { ...node, artifactRefs: [file] } : node
      )
      vi.spyOn(f.authority, 'get').mockImplementation((id) =>
        id === runId ? { ...run, nodes } : null
      )
      const sends = f.provider.sends.length
      const first = f.dispatcher.promote('intent')
      expect(first.contract.acceptedArtifact).toEqual(file)
      // The approved root is pinned from the accepting agent's real workspace, and the local host is
      // recorded, so the accepted file is readable ONLY from where it was accepted.
      expect(first.contract.acceptedArtifactAuthority).toEqual({
        executionHostId: 'local',
        approvedRoot: expectedRoot(f)
      })
      expect(f.f.kernel.getWorkflowReviewContract('contract')?.acceptedArtifactAuthority).toEqual(
        first.contract.acceptedArtifactAuthority
      )
      expect(f.dispatcher.promote('intent').replayed).toBe(true)
      expect(f.dispatcher.promote('intent').contract.acceptedArtifactAuthority).toEqual(
        first.contract.acceptedArtifactAuthority
      )
      expect(f.provider.sends).toHaveLength(sends)
      const changed = {
        ...run,
        nodes: nodes.map((node) =>
          node.nodeId === 'executor'
            ? {
                ...node,
                artifactRefs: [
                  ArtifactRefSchema.parse({
                    ...file,
                    refId: 'replacement',
                    sha256: `sha256:${'b'.repeat(64)}`
                  })
                ]
              }
            : node
        )
      }
      const replacedView = readWorkflowReviewDeliveryView(
        { repository: f.f.kernel, run: changed },
        first.contract
      )
      expect(replacedView?.acceptedArtifact).toEqual(file)
      expect(first.contract.acceptedArtifactAuthority).toEqual({
        executionHostId: 'local',
        approvedRoot: expectedRoot(f)
      })
    } finally {
      f.db.close()
    }
  })
  it.each(['accept', 'rework'] as const)(
    'atomically promotes authenticated %s once, never delivers or resends',
    async (decision) => {
      const f = nativeFixture()
      f.provider.review.decision = decision
      try {
        const runId = await complete(f)
        const evidence = f.dispatcher.readVerdictEvidence('intent')
        expect(evidence.verdict.decision).toBe(decision)
        expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
        const first = f.dispatcher.promote('intent')
        expect(first.replayed).toBe(false)
        expect(first.contract.status).toBe(decision === 'accept' ? 'accepted' : 'rework_requested')
        expect(first.contract.workflowRunId).toBe(runId)
        expect(first.contract.draftRefId).toBe(evidence.draftRefId)
        expect(first.contract.deliveryRefId).toBeUndefined()
        expect(first.contract.participants.coordinator).toEqual(f.f.intent.coordinator)
        for (const role of ['executor', 'reviewer'] as const) {
          const identity = f.authority.getNodeExecutionIdentity(runId, role)!
          expect(first.contract.participants[role]).toEqual({
            actorId: `studio:managed-agent:${role}`,
            systemId: identity.provider,
            sessionId: identity.sessionId,
            nativeBinding: {
              workflowRunId: runId,
              nodeId: role,
              taskId: identity.taskId,
              dispatchId: identity.completion!.dispatchId,
              turnId: identity.completion!.turnId
            }
          })
          expect(first.contract.participants[role].roomBinding).toBeUndefined()
        }
        expect(first.contract.reworkCount).toBe(decision === 'accept' ? 0 : 1)
        expect(f.dispatcher.promote('intent')).toEqual({ replayed: true, contract: first.contract })
        expect(f.provider.sends).toHaveLength(2)
      } finally {
        f.db.close()
      }
    }
  )

  it.each(['wrong-draft', 'unknown-decision', 'missing-draft'] as const)(
    'refuses a genuinely completed but invalid reviewer verdict: %s',
    async (kind) => {
      const f = nativeFixture()
      if (kind === 'wrong-draft') {
        f.provider.review.receivedDraft = { title: 'substituted' }
      }
      if (kind === 'unknown-decision') {
        f.provider.review.decision = 'approve-everything'
      }
      if (kind === 'missing-draft') {
        f.provider.review.receivedDraft = null
      }
      try {
        await complete(f)
        expect(f.dispatcher.readInputEvidence('intent')).toBeDefined()
        expect(() => f.dispatcher.promote('intent')).toThrow('workflow_review_verdict_mismatch')
        expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
        expect(f.provider.sends).toHaveLength(2)
      } finally {
        f.db.close()
      }
    }
  )

  it('refuses promotion when reviewer transport receipt is missing', async () => {
    const f = nativeFixture()
    try {
      const runId = await complete(f)
      const taskId = f.authority.getNodeExecutionIdentity(runId, 'reviewer')!.taskId
      f.db.db
        .prepare("UPDATE tasks SET result = json_remove(result, '$.inputReceipt') WHERE id = ?")
        .run(taskId)
      expect(() => f.dispatcher.promote('intent')).toThrow('workflow_review_input_receipt_missing')
      expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
    } finally {
      f.db.close()
    }
  })

  it('does not promote pending intent or incomplete native execution', () => {
    const f = nativeFixture()
    try {
      f.dispatcher.prepare(f.f.intent)
      expect(() => f.dispatcher.promote('intent')).toThrow('workflow_review_input_run_mismatch')
      expect(f.f.kernel.getWorkflowReviewContract('contract')).toBeNull()
      expect(f.provider.sends).toHaveLength(0)
    } finally {
      f.db.close()
    }
  })
})
