/** New-process reads only: original n8n receipts and kernel artifacts after owned services close. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve, relative, basename, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { prepareApprovalRuntime } from './n8n-approval-test-runtime.mjs'
import { N8nExecutionSnapshotSchema } from '../../src/main/workflow-n8n/n8n-execution-snapshot.ts'
import { outputsFromN8nExecution } from '../../src/main/workflow-n8n/n8n-execution-outputs.ts'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository.ts'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane.ts'

const directory = resolve(process.argv[2] ?? '')
assert(
  basename(dirname(directory)).startsWith('agent-studio-recipe-live-') &&
    basename(directory).startsWith('studio-n8n-workflow-launch-'),
  'Owned recipe evidence directory required'
)
const proof = JSON.parse(readFileSync(join(directory, 'result.json'), 'utf8'))
assert.equal(proof.status, 'pass')
assert(
  [
    'recipes',
    'reusable',
    'assets',
    'assetarchive',
    'assetdates',
    'profiles',
    'calendarlog',
    'publishlog',
    'information',
    'imageediting',
    'charts',
    'novels',
    'memes',
    'writingvoice',
    'videoarticle',
    'paperhostprobe'
  ].includes(proof.businessScenario),
  'Require a supported saved recipe'
)
assert.equal(proof.providerSends, 1)
if (proof.businessScenario === 'paperhostprobe') {
  const { paperhostprobeScenario } = await import('./easel-paperhostprobe-workflow-scenario.mjs')
  assert.deepEqual(paperhostprobeScenario.verify(directory), proof.scenarioEvidence)
}
if (proof.businessScenario === 'videoarticle') {
  const { videoarticleScenario } = await import('./easel-videoarticle-workflow-scenario.mjs')
  assert.deepEqual(videoarticleScenario.verify(directory), proof.scenarioEvidence)
  assert.deepEqual(videoarticleScenario.readPersisted(directory), {
    freshMediaInfoReads: 4,
    artifactsUnchanged: true,
    transcriptionOrFramesReplayed: false
  })
}
if (proof.businessScenario === 'writingvoice') {
  const { writingvoiceScenario } = await import('./easel-writingvoice-workflow-scenario.mjs')
  assert.deepEqual(writingvoiceScenario.verify(directory), proof.scenarioEvidence)
  assert.deepEqual(writingvoiceScenario.readPersisted(directory), {
    freshSharedPreparation: 1,
    artifactsUnchanged: true,
    authoringReplayed: false
  })
}
if (proof.businessScenario === 'memes') {
  const { memesScenario } = await import('./easel-memes-workflow-scenario.mjs')
  assert.deepEqual(memesScenario.verify(directory), proof.scenarioEvidence)
  assert.deepEqual(memesScenario.readPersisted(directory), {
    freshHostReads: 3,
    artifactsUnchanged: true,
    generationReplayed: false
  })
}
if (proof.businessScenario === 'novels') {
  const { novelsScenario } = await import('./easel-novels-workflow-scenario.mjs')
  assert.deepEqual(novelsScenario.verify(directory), proof.scenarioEvidence)
  assert.deepEqual(novelsScenario.readPersisted(directory), {
    freshOriginalReads: 4,
    artifactsUnchanged: true,
    creativeGenerationReplayed: false
  })
}
if (proof.businessScenario === 'charts') {
  const { chartsScenario } = await import('./easel-charts-workflow-scenario.mjs')
  assert.deepEqual(chartsScenario.verify(directory), proof.scenarioEvidence)
  assert.deepEqual(chartsScenario.readPersisted(directory), {
    freshHostReads: 4,
    artifactsUnchanged: true,
    chartGenerationReplayed: false
  })
}
if (proof.businessScenario === 'imageediting') {
  const { imageeditingScenario } = await import('./easel-imageediting-workflow-scenario.mjs')
  assert.deepEqual(imageeditingScenario.verify(directory), proof.scenarioEvidence)
  assert.deepEqual(imageeditingScenario.readPersisted(directory), {
    freshHostReads: 11,
    profileRetained: true,
    artifactsUnchanged: true
  })
}
if (proof.businessScenario === 'assetarchive') {
  const { assetarchiveScenario } = await import('./easel-assetarchive-workflow-scenario.mjs')
  // Recheck moved bytes, original ids/tags and the retained alias without any business replay.
  assert.deepEqual(assetarchiveScenario.verify(directory), proof.scenarioEvidence)
}
if (proof.businessScenario === 'assetdates') {
  const { assetdatesScenario } = await import('./easel-assetdates-workflow-scenario.mjs')
  assert.deepEqual(assetdatesScenario.verify(directory), proof.scenarioEvidence)
}
if (proof.businessScenario === 'profiles') {
  const { profilesScenario } = await import('./easel-profiles-workflow-scenario.mjs')
  assert.deepEqual(profilesScenario.verify(directory), proof.scenarioEvidence)
}
if (proof.businessScenario === 'calendarlog') {
  const { calendarlogScenario } = await import('./easel-calendarlog-workflow-scenario.mjs')
  assert.deepEqual(calendarlogScenario.verify(directory), proof.scenarioEvidence)
}
if (proof.businessScenario === 'publishlog') {
  const { publishlogScenario } = await import('./easel-publishlog-workflow-scenario.mjs')
  assert.deepEqual(publishlogScenario.verify(directory), proof.scenarioEvidence)
}
if (proof.businessScenario === 'information') {
  const { informationScenario } = await import('./easel-information-workflow-scenario.mjs')
  assert.deepEqual(informationScenario.verify(directory), proof.scenarioEvidence)
  assert.deepEqual(informationScenario.readPersisted(directory), {
    freshHostReads: 4,
    ideaCount: 2,
    collectionUnchanged: true,
    profileRetained: true
  })
}
const runtime = await prepareApprovalRuntime(join(directory, 'engine'))
const saved = runtime.read(proof.originalExecutionId)
const database = new DatabaseSync(join(directory, 'engine/.n8n/database.sqlite'), {
  readOnly: true
})
const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
try {
  const row = database
    .prepare(
      'SELECT e.workflowId, e.mode, e.startedAt, e.stoppedAt, d.workflowData ' +
        'FROM execution_entity e JOIN execution_data d ON d.executionId=e.id WHERE e.id=?'
    )
    .get(proof.originalExecutionId)
  assert(row)
  const snapshot = N8nExecutionSnapshotSchema.parse({
    ...saved,
    workflowId: row.workflowId,
    mode: row.mode,
    startedAt: row.startedAt,
    stoppedAt: row.stoppedAt,
    workflowData: JSON.parse(row.workflowData)
  })
  assert.equal(snapshot.status, 'success')
  const outputs = outputsFromN8nExecution(snapshot)
  assert.equal(outputs.length, 1)
  const receipt = outputs[0].receipt
  assert.equal(receipt.nativeTurnId, proof.originalNativeTurn)
  assert.equal(receipt.resultRef.ownerAgentId, proof.managedAgentId)
  assert.deepEqual(kernel.getReference(receipt.resultRef.refId), receipt.resultRef)
  const dataPlane = new WorkflowDataPlane({
    repository: kernel,
    agents: { getManagedAgentInstances: () => [] }
  })
  assert(
    dataPlane.readProviderResultMaterialization(receipt.resultRef)?.length > 0,
    'Saved reply remains readable without resuming the provider'
  )
  const artifacts = []
  let supersededObservedReferences = 0
  for (const ref of receipt.artifactRefs) {
    const path = fileURLToPath(ref.uri)
    const within = relative(directory, path)
    assert(within && !within.startsWith('..'), 'Only this execution workspace artifacts')
    const metadata = kernel.getArtifactMetadata(ref.refId)
    assert(metadata, 'Durable artifact metadata required')
    assert.equal(ref.sha256, `sha256:${metadata.sha256}`)
    assert.equal(metadata.byteLength, ref.byteLength)
    assert.equal(metadata.uri, ref.uri)
    const completed = [
      'novels',
      'memes',
      'writingvoice',
      'videoarticle',
      'paperhostprobe'
    ].includes(proof.businessScenario)
      ? proof.scenarioEvidence.artifacts.find(
          (item) => item.path && join(...item.path.split('/')) === within
        )
      : undefined
    if (completed && ref.sha256 !== `sha256:${completed.sha256}`) {
      supersededObservedReferences++
      continue
    }
    const bytes = readFileSync(path)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    assert.equal(ref.sha256, `sha256:${sha256}`)
    assert.equal(ref.byteLength, bytes.length)
    artifacts.push({ path: within, bytes: bytes.length, sha256: ref.sha256 })
  }
  const expectedPaths = proof.scenarioEvidence.artifacts.map(
    (artifact) => artifact.path ?? `outputs/preflight/${artifact.filename}`
  )
  expectedPaths.push(proof.scenarioEvidence.metadataPath ?? 'outputs/preflight/module-result.json')
  for (const path of expectedPaths) {
    assert(
      artifacts.some((item) => item.path === join(...path.split('/'))),
      `Saved ${path} required`
    )
  }
  const count = database
    .prepare('SELECT count(*) AS count FROM execution_entity WHERE workflowId=?')
    .get(row.workflowId)
  assert.equal(count.count, 1)
  assert.deepEqual(outputsFromN8nExecution(snapshot), outputs)
  writeFileSync(
    join(directory, 'persisted-reload.json'),
    JSON.stringify(
      {
        status: 'pass',
        executionId: snapshot.id,
        recipe: proof.scenarioEvidence.recipe,
        providerSends: proof.providerSends,
        nativeTurnId: receipt.nativeTurnId,
        artifacts,
        artifactMetadataEntries: receipt.artifactRefs.length,
        supersededObservedReferences,
        originalExecutionCount: count.count,
        nativeProviderResumed: false,
        n8nServiceStarted: false,
        applicationRestartTested: false
      },
      null,
      2
    )
  )
} finally {
  database.close()
  kernel.close()
}
