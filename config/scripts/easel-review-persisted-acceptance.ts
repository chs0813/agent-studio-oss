/** A separate process observes saved original review/n8n evidence; it never starts providers. */
import assert from 'node:assert/strict'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { WorkflowReviewReportSchema } from '../../src/shared/agent-studio/workflow-review-draft-reference'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue'
import { N8nReviewExecutionReader } from '../../src/main/workflow-n8n/n8n-review-execution-reader'
import { isPathInsideOrEqual } from '../../src/shared/cross-platform-path'
import { verifyReviewCanaryArtifact } from './native-workflow-review-canary-artifact'
import { prepareApprovalRuntime } from './n8n-approval-test-runtime.mjs'
import { recipesScenario } from './easel-recipes-workflow-scenario.mjs'

const directory = realpathSync(resolve(process.argv[2] ?? ''))
assert(basename(directory).startsWith('review-live-'), 'Require the existing owned review case')
const saved = z
  .object({
    view: z.object({ contractId: z.string(), workflowRunId: z.string() }),
    contract: z.object({ deliveryRefId: z.string() })
  })
  .parse(JSON.parse(readFileSync(join(directory, 'result.json'), 'utf8')))
assert.equal(JSON.parse(readFileSync(join(directory, 'closed.json'), 'utf8')).closed, true)
const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
const queue = new NativeChatMessageQueue({
  databasePath: join(directory, 'native-chat-queue.sqlite'),
  adapters: new Map()
})
const reader = new N8nReviewExecutionReader(kernel, queue)
try {
  const contract = kernel.getWorkflowReviewContract(saved.view.contractId)
  assert(contract?.status === 'delivered')
  const intents = kernel
    .listWorkflowReviewIntents()
    .filter((intent) => intent.contractId === contract.contractId)
    .sort((left, right) => left.round - right.round)
  const acceptedIntent = intents.at(-1)
  assert(acceptedIntent && acceptedIntent.round >= 1 && acceptedIntent.round <= 2)
  assert.equal(acceptedIntent.workflowRunId, saved.view.workflowRunId)
  assert.equal(intents.length, acceptedIntent.round + 1)
  for (const [round, intent] of intents.entries()) {
    assert.equal(intent.round, round)
    assert.equal(
      kernel.getWorkflowReviewNativePromotion(intent.intentId)?.status,
      intent === acceptedIntent ? 'accepted' : 'rework_requested'
    )
  }
  assert.equal(contract.deliveryRefId, saved.contract.deliveryRefId)
  assert(contract.acceptedArtifact)
  const ref = contract.acceptedArtifact
  const path = realpathSync(ref.uri.startsWith('file://') ? fileURLToPath(ref.uri) : ref.uri)
  assert(isPathInsideOrEqual(directory, path), 'Read only the owned accepted artifact')
  const draft = WorkflowReviewReportSchema.parse(JSON.parse(readFileSync(path, 'utf8')))
  const artifact = verifyReviewCanaryArtifact({
    artifactRefs: [ref],
    workingDirectory: directory,
    fileName: draft.artifactPath,
    expectedDraft: draft
  })
  assert.equal(kernel.getArtifactMetadata(ref.refId)?.sha256, artifact.actualHexSha256)
  const runtime = await prepareApprovalRuntime(join(directory, 'n8n-engine'))
  const launches = kernel
    .listN8nReviewLaunches()
    .filter(
      (launch) =>
        kernel.getWorkflowReviewIntent(launch.intentId)?.contractId === contract.contractId
    )
  assert(launches.length >= 2, 'Both actual review rounds must remain saved')
  for (const launch of launches) {
    assert(launch.execution)
    assert.equal(reader.get(launch.workflowRunId)?.status, 'completed')
    assert.equal(runtime.read(launch.execution.executionId).status, 'success')
    const nodes = ['executor', 'reviewer'].map((node) =>
      reader.getNodeExecutionIdentity(launch.workflowRunId, node)
    )
    assert(nodes.every((node) => node?.completion?.inputReceipt))
    assert.equal(new Set(nodes.map((node) => node?.provider)).size, 2)
    assert.equal(new Set(nodes.map((node) => node?.sessionId)).size, 2)
  }
  const outputs = recipesScenario.verify(directory)
  writeFileSync(
    join(directory, 'persisted-result.json'),
    JSON.stringify(
      {
        status: 'accepted',
        separateProcess: true,
        originalN8nExecutionIds: launches.map((launch) => launch.execution?.executionId),
        contractStatus: contract.status,
        reworkCount: contract.reworkCount,
        reworkRounds: acceptedIntent.round,
        deliveryRefId: contract.deliveryRefId,
        artifact,
        outputs,
        providerStarts: 0,
        providerSends: 0,
        n8nStarts: 0
      },
      null,
      2
    )
  )
} finally {
  queue.close()
  kernel.close()
}
console.log(
  'Saved original review rounds, delivery and artifact bytes verified without restarting execution.'
)
