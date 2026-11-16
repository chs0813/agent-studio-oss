import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { N8nEngineClient } from '../../src/main/workflow-n8n/n8n-engine-client.ts'
import { runProcess, spawnProcess } from '../../src/shared/child-process/run-process.ts'
import { prepareApprovalRuntime } from './n8n-approval-test-runtime.mjs'
import { createIsolatedN8nApiKey } from './n8n-public-api-test-owner.mjs'
import { build, stop as stopBuildService } from 'esbuild'
import { forceTerminateProcessTree } from '../../src/shared/child-process/process-tree-termination.ts'
import {
  createOwnedProcessMetrics,
  readResourcePhase,
  summarizeProcessMetricPhases
} from './n8n-owned-process-metrics.mjs'

assert(process.env.N8N_NODE_PATH && process.env.N8N_CLI_PATH)
const directory = mkdtempSync(join(tmpdir(), 'agent-studio-n8n-public-controls-'))
const resourceProof = process.env.ORCA_N8N_RESOURCE_PROOF === '1'
if (resourceProof) {
  assert(
    ['darwin', 'linux'].includes(process.platform),
    'Resource proof requires a local POSIX host'
  )
  assert(
    process.env.ORCA_N8N_AUTOMATION_UI_PROOF === '1',
    'Resource proof requires the native automation scenario'
  )
}
const resourceMetrics = resourceProof
  ? createOwnedProcessMetrics({
      pid: process.pid,
      readTable: () => runProcess({ program: 'ps', args: ['-eo', 'pid=,ppid=,rss=,time=,comm='] })
    })
  : null
const resourceErrors = []
let engineReadinessMs = null
const runtime = await prepareApprovalRuntime(directory)
let key
const namespaceProof =
  process.env.ORCA_N8N_ENGINE_NAMESPACE_UI_PROOF === '1' ||
  process.env.ORCA_N8N_SCOPED_CONTROLS_UI_PROOF === '1'
const editorProof =
  process.env.ORCA_N8N_EDITOR_UI_PROOF === '1' ||
  process.env.ORCA_N8N_AGENT_WORKFLOW_UI_PROOF === '1' ||
  process.env.ORCA_N8N_CONTROLS_UI_PROOF === '1' ||
  process.env.ORCA_N8N_AUTOMATION_UI_PROOF === '1' ||
  namespaceProof
let peerRuntime
let peerKey
try {
  await resourceMetrics?.sample('fixture-base-before-engine')
  const engineStartedAt = performance.now()
  await runtime.start()
  engineReadinessMs = Math.round(performance.now() - engineStartedAt)
  if (resourceMetrics) {
    await resourceMetrics.sample('engine-idle')
    await new Promise((resolve) => setTimeout(resolve, 15_000))
    await resourceMetrics.sample('engine-idle')
  }
  key = await createIsolatedN8nApiKey(runtime.baseUrl, {
    workflowPublication: process.env.ORCA_N8N_AUTOMATION_UI_PROOF === '1',
    nativeBridgeCredentials:
      process.env.ORCA_N8N_AGENT_WORKFLOW_UI_PROOF === '1' ||
      process.env.ORCA_N8N_CONTROLS_UI_PROOF === '1' ||
      process.env.ORCA_N8N_AUTOMATION_UI_PROOF === '1' ||
      namespaceProof
  })
  const client = new N8nEngineClient(runtime.baseUrl, key.apiKey)
  const workflow = await client.createWorkflow({
    name: 'Public execution stop acceptance',
    settings: { executionOrder: 'v1' },
    nodes: [
      {
        name: 'Start',
        type: 'n8n-nodes-base.manualTrigger',
        typeVersion: 1,
        position: [0, 0],
        parameters: {}
      },
      {
        name: 'Waiting',
        type: 'n8n-nodes-base.wait',
        typeVersion: 1.1,
        position: [200, 0],
        parameters: { amount: 3600, unit: 'seconds' }
      },
      {
        name: 'Never delivered',
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        position: [400, 0],
        parameters: {}
      }
    ],
    connections: {
      Start: { main: [[{ node: 'Waiting', type: 'main', index: 0 }]] },
      Waiting: { main: [[{ node: 'Never delivered', type: 'main', index: 0 }]] }
    }
  })
  await runtime.stop()
  const waitingCli = spawnProcess({
    program: process.env.N8N_NODE_PATH,
    args: [process.env.N8N_CLI_PATH, 'execute', `--id=${workflow.id}`, '--rawOutput'],
    env: runtime.env
  })
  const chunks = []
  waitingCli.stdout?.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
  waitingCli.stderr?.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
  const closed = new Promise((resolve, reject) => {
    waitingCli.once('close', resolve)
    waitingCli.once('error', reject)
  })
  let waiting
  try {
    const deadline = Date.now() + 60000
    while (Date.now() < deadline) {
      try {
        const observed = runtime.read()
        if (observed.status === 'waiting') {
          waiting = observed
          break
        }
      } catch {
        /* No execution has been persisted yet. */
      }
      if (waitingCli.exitCode !== null || waitingCli.signalCode !== null) {
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    assert(waiting, 'Controlled n8n execution must reach the durable waiting boundary')
  } finally {
    await forceTerminateProcessTree(waitingCli)
    await closed
    writeFileSync(join(directory, 'execute-private.log'), Buffer.concat(chunks), { mode: 0o600 })
  }
  const cliBoundary = {
    durableWaitObserved: true,
    stoppedOwnedCliAfterWait: true,
    exitCode: waitingCli.exitCode,
    signal: waitingCli.signalCode
  }
  assert.equal(waiting.status, 'waiting')
  await runtime.start()
  const listed = await client.listExecutions({
    workflowId: workflow.id,
    status: 'waiting',
    limit: 10
  })
  assert(listed.data.some((row) => row.id === waiting.id))
  const stopped = await client.stopExecution(waiting.id)
  assert.equal(stopped.id, waiting.id)
  assert.equal(stopped.status, 'canceled')
  assert.equal((await client.getExecution(waiting.id)).status, 'canceled')
  const actual = runtime.read(waiting.id)
  assert.equal(actual.status, 'canceled')
  assert(!actual.data.resultData.runData['Never delivered'])
  let uiReceipt = null
  if (
    process.env.ORCA_N8N_ENGINE_UI_PROOF === '1' ||
    process.env.ORCA_N8N_WORKFLOW_UI_PROOF === '1' ||
    process.env.ORCA_N8N_EDITOR_UI_PROOF === '1' ||
    process.env.ORCA_N8N_AGENT_WORKFLOW_UI_PROOF === '1' ||
    process.env.ORCA_N8N_CONTROLS_UI_PROOF === '1' ||
    process.env.ORCA_N8N_AUTOMATION_UI_PROOF === '1' ||
    namespaceProof
  ) {
    if (namespaceProof) {
      peerRuntime = await prepareApprovalRuntime(
        mkdtempSync(join(tmpdir(), 'studio-n8n-namespace-peer-'))
      )
      await peerRuntime.start()
      peerKey = await createIsolatedN8nApiKey(peerRuntime.baseUrl, {
        nativeBridgeCredentials: true
      })
    }
    const inputPath = join(directory, 'engine-ui-input.private.json')
    writeFileSync(
      inputPath,
      JSON.stringify({
        baseUrl: runtime.baseUrl,
        apiKey: key.apiKey,
        ...(peerRuntime && peerKey
          ? {
              peerEngine: {
                baseUrl: peerRuntime.baseUrl,
                apiKey: peerKey.apiKey,
                ownerLogin: peerKey.ownerLogin
              }
            }
          : {}),
        ...(process.env.ORCA_N8N_AGENT_WORKFLOW_UI_PROOF === '1' ||
        process.env.ORCA_N8N_CONTROLS_UI_PROOF === '1' ||
        namespaceProof
          ? { probeEnv: runtime.env }
          : {}),
        ...(editorProof ? { ownerLogin: key.ownerLogin } : {})
      }),
      {
        mode: 0o600
      }
    )
    try {
      const runner = resolve('node_modules/.cache/studio-n8n-registered-host/engine-ui.mjs')
      await build({
        entryPoints: ['config/scripts/n8n-native-host-ui-acceptance.mjs'],
        bundle: true,
        platform: 'node',
        format: 'esm',
        packages: 'external',
        outfile: runner
      })
      let pendingSample = Promise.resolve()
      const sampler = resourceMetrics
        ? setInterval(() => {
            pendingSample = pendingSample
              .then(() => resourceMetrics.sample(readResourcePhase(directory, 'source-bootstrap')))
              .catch((error) => resourceErrors.push(error.message))
          }, 1000)
        : null
      let ui
      try {
        ui = await runProcess({
          program: process.execPath,
          args: [runner],
          env: {
            ...process.env,
            ORCA_BACKGROUND_LAUNCH: '1',
            ORCA_N8N_ENGINE_UI_INPUT_FILE: inputPath,
            ...(resourceProof ? { ORCA_N8N_RESOURCE_RECEIPT_DIRECTORY: directory } : {})
          },
          timeoutMs:
            process.env.ORCA_N8N_AUTOMATION_UI_PROOF === '1'
              ? 420000
              : process.env.ORCA_N8N_CONTROLS_UI_PROOF === '1' || namespaceProof
                ? 240000
                : 120000,
          terminationBarrier: true
        })
      } finally {
        if (sampler) {
          clearInterval(sampler)
        }
        await pendingSample
      }
      await resourceMetrics?.sample('source-closed-engine-idle')
      writeFileSync(join(directory, 'engine-ui-driver.log'), ui.stdout + ui.stderr)
      writeFileSync(
        join(directory, 'engine-ui-process.json'),
        JSON.stringify({ code: ui.code, signal: ui.signal, timedOut: ui.timedOut })
      )
      assert.equal(ui.code, 0, 'Hidden source connection card proof')
      uiReceipt = JSON.parse(ui.stdout.trim().split('\n').at(-1))
    } finally {
      rmSync(inputPath, { force: true })
    }
  }
  writeFileSync(
    join(directory, 'receipt.json'),
    JSON.stringify(
      {
        status: 'passed',
        workflowId: workflow.id,
        executionId: waiting.id,
        persistedStatus: actual.status,
        officialPublicClient: true,
        cliBoundary,
        authoritativeGetAfterStop: true,
        deliveryNotReached: true,
        providerCalls:
          process.env.ORCA_N8N_CONTROLS_UI_PROOF === '1' || namespaceProof
            ? JSON.parse(readFileSync(join(uiReceipt.directory, 'receipt.json'), 'utf8'))
                .providerCalls
            : 0,
        newAgentIdentities: 0,
        appBuildOrPackage: false,
        uiReceipt
      },
      null,
      2
    )
  )
  console.log(JSON.stringify({ status: 'passed', directory }))
} catch (error) {
  writeFileSync(
    join(directory, 'receipt.json'),
    JSON.stringify({ status: 'failed', error: error.message })
  )
  console.error(JSON.stringify({ status: 'failed', directory, error: error.message }))
  process.exitCode = 1
} finally {
  if (peerRuntime) {
    if (peerKey) {
      await peerKey.revoke()
    }
    await peerRuntime.stop()
  }
  if (key) {
    await runtime.startIfStopped()
    await key.revoke()
  }
  await runtime.stop()
  if (resourceMetrics) {
    stopBuildService()
    await new Promise((resolve) => setTimeout(resolve, 250))
    await resourceMetrics.sample('engine-stopped')
    const ownedChildren = resourceMetrics.ownedPids().filter((pid) => pid !== process.pid)
    const remaining = ownedChildren.length
      ? await runProcess({ program: 'ps', args: ['-p', ownedChildren.join(','), '-o', 'pid='] })
      : { stdout: '' }
    const ownedProcessesExited = remaining.stdout.trim() === ''
    const publicAcceptancePassed =
      JSON.parse(readFileSync(join(directory, 'receipt.json'), 'utf8')).status === 'passed'
    const completeSourcePhases = [
      'source-idle',
      'source-native-workflow',
      'source-post-task-idle'
    ].every((phase) => resourceMetrics.samples.some((sample) => sample.phase === phase))
    writeFileSync(
      join(directory, 'resource-receipt.json'),
      JSON.stringify(
        {
          status:
            resourceErrors.length === 0 &&
            ownedProcessesExited &&
            publicAcceptancePassed &&
            completeSourcePhases
              ? 'passed'
              : 'failed',
          scope:
            'isolated acceptance launcher, original n8n service, source Electron component and original native provider descendants',
          wholeAppBuild: false,
          platform: process.platform,
          nodeVersion: process.version,
          engineReadinessMs,
          samples: resourceMetrics.samples,
          phaseSummary: summarizeProcessMetricPhases(resourceMetrics.samples),
          ownedProcessesExited,
          publicAcceptancePassed,
          completeSourcePhases,
          remainingOwnedPids: remaining.stdout.trim().split(/\s+/).filter(Boolean).map(Number),
          errors: resourceErrors,
          note: 'Sampled peaks and CPU intervals are observations, not full-application or remote-host benchmarks. Phase transitions have no CPU interval; exited-between-sample CPU is unobserved.'
        },
        null,
        2
      ),
      { mode: 0o600 }
    )
    assert.equal(resourceErrors.length, 0, 'Owned process resource sampling failed')
    assert(ownedProcessesExited, 'Measured owned children must exit')
    if (publicAcceptancePassed) {
      assert(completeSourcePhases, 'Completed native resource phases required')
    }
  }
}
