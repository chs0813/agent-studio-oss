import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from 'playwright-core'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { N8nNativeAgentTasks } from '../../src/main/workflow-n8n/n8n-native-agent-task.ts'
import { startN8nAgentTaskHttp } from '../../src/main/workflow-n8n/n8n-agent-task-http.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { getOrcaElectronLaunchArgs } from '../../tests/e2e/helpers/electron-launch-args.ts'
import { getE2ECompletedOnboardingProfile } from '../../tests/e2e/helpers/e2e-completed-onboarding-profile.ts'
import { prepareRoleTemplateSubscriptionFixture } from './managed-agent-role-template-live-acceptance.mjs'
import {
  nativeAgentProofWorkflow,
  nativeAgentHumanApprovalWorkflow
} from './n8n-native-agent-workflow.mjs'
import { prepareApprovalRuntime } from './n8n-approval-test-runtime.mjs'
import { N8nNativeTaskOutput } from '../../src/main/workflow-n8n/n8n-native-task-output.ts'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository.ts'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane.ts'
import { nativeLocalFileArtifactRef } from '../../src/main/native-session/native-local-file-artifacts.ts'

import { preparePublishedContentScenario } from './n8n-published-content-scenario.mjs'

const approvalDecision = process.env.ORCA_N8N_PROOF_HUMAN_GATE
assert(
  !approvalDecision || ['approved', 'rejected'].includes(approvalDecision),
  'Unknown controlled approval test case'
)

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const source = process.env.ORCA_N8N_TEST_AGENT_PROFILE
if (!source?.startsWith('/tmp/agent-studio-')) {
  throw new Error('Dedicated test profile required')
}
const sourceHash = hash(readFileSync(source))
const testAgent = JSON.parse(readFileSync(source, 'utf8')).managedAgentInstances.find(
  (entry) => entry.id === 'installed-codex-ui-seed' && entry.system === 'codex'
)
assert(testAgent, 'Existing stable Codex test Agent required')
const directory = mkdtempSync(join(tmpdir(), 'agent-studio-n8n-native-'))
const workspace = join(directory, 'workspace')
const userDataDir = join(directory, 'user-data')
mkdirSync(workspace)
mkdirSync(userDataDir)
const sourceScenario = process.env.ORCA_N8N_STUDIO_SOURCE_RECEIPT
  ? preparePublishedContentScenario(
      process.env.ORCA_N8N_STUDIO_SOURCE_RECEIPT,
      workspace,
      testAgent.id
    )
  : null
const artifactPaths = sourceScenario?.paths ?? ['nw1-proof.txt']
assert.equal((await runProcess({ program: 'git', args: ['init', workspace] })).code, 0)
const profile = getE2ECompletedOnboardingProfile()
writeFileSync(
  join(userDataDir, 'orca-data.json'),
  JSON.stringify({
    ...profile,
    settings: { ...profile.settings, nativeChatEnabled: true },
    managedAgentInstances: [
      {
        ...testAgent,
        workspacePath: workspace,
        tabId: null,
        providerSession: undefined,
        providerSessionLifecycle: undefined
      }
    ]
  })
)
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: { ORCA_USER_DATA_PATH: userDataDir },
  extraEnv: { ORCA_BACKGROUND_LAUNCH: '1', ORCA_E2E_HEADLESS: '1' },
  userDataDir
})
const subscription = prepareRoleTemplateSubscriptionFixture(isolation.isolatedHome)
const config = join(isolation.isolatedHome, '.codex', 'config.toml')
writeFileSync(
  config,
  readFileSync(config, 'utf8').replace(
    'sandbox_mode = "read-only"',
    'sandbox_mode = "workspace-write"'
  ),
  { mode: 0o600 }
)
let app
let endpoint
let repository
const receipt = {
  status: 'running',
  directory,
  stableAgentId: testAgent.id,
  sourceProfileSha256: sourceHash
}
writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
console.log(JSON.stringify({ stage: 'launch', directory }))
try {
  assert(process.env.ELECTRON_EXEC_PATH, 'Existing verified Electron runtime required')
  app = await _electron.launch({
    executablePath: process.env.ELECTRON_EXEC_PATH,
    args: [
      `--user-data-dir=${userDataDir}`,
      ...getOrcaElectronLaunchArgs(resolve('out/main/index.js'), false)
    ],
    env: { ...isolation.env, ELECTRON_RUN_AS_NODE: undefined, NODE_OPTIONS: undefined },
    timeout: 30_000
  })
  assert(
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().every((w) => !w.isVisible())
    )
  )
  const page = await app.firstWindow()
  await page.waitForFunction(() => Boolean(window.api?.nativeChat?.createSession))
  const created = await page.evaluate(
    ({ managedAgentId, cwd }) =>
      window.api.nativeChat.createSession({
        agent: 'codex',
        managedAgentId,
        cwd
      }),
    { managedAgentId: testAgent.id, cwd: workspace }
  )
  assert(created.ok, created.error)
  const binding = {
    agent: 'codex',
    managedAgentId: testAgent.id,
    sessionId: created.sessionId,
    cwd: workspace
  }
  const frames = []
  await page.exposeFunction('nw1Frame', (frame) => frames.push(frame))
  await page.evaluate(
    (b) => window.api.nativeChat.subscribe({ ...b }, (frame) => window.nw1Frame(frame)),
    binding
  )
  const tasks = new N8nNativeAgentTasks({
    connectionId: 'isolated-n8n-acceptance',
    // The reused installed host is pinned to this private fixture session; product hosts
    // must query findManagedRequest across persisted scopes before admission.
    findAccepted: async (id, key) => {
      assert.equal(id, binding.managedAgentId)
      const snapshot = await page.evaluate(
        (b) =>
          window.api.nativeChat.getQueue(b.agent, b.sessionId, {
            managedAgentId: b.managedAgentId,
            cwd: b.cwd
          }),
        binding
      )
      return snapshot.items.find((item) => item.idempotencyKey === key) ?? null
    },
    resolveBinding: async (id) => {
      assert.equal(id, binding.managedAgentId)
      return binding
    },
    getQueue: (b) =>
      page.evaluate(
        (b) =>
          window.api.nativeChat.getQueue(b.agent, b.sessionId, {
            managedAgentId: b.managedAgentId,
            cwd: b.cwd
          }),
        b
      ),
    send: (b, text, clientRequestId) =>
      page.evaluate(
        ({ b, text, clientRequestId }) =>
          window.api.nativeChat.send(b.agent, b.sessionId, text, {
            managedAgentId: b.managedAgentId,
            cwd: b.cwd,
            clientRequestId
          }),
        { b, text, clientRequestId }
      )
  })
  repository = new CollaborationKernelRepository(join(directory, 'output-registry.sqlite'))
  const dataPlane = new WorkflowDataPlane({
    repository,
    agents: {
      getManagedAgentInstances: () => [
        { ...testAgent, workspacePath: workspace, providerSession: created.providerSession }
      ]
    }
  })
  const outputs = new N8nNativeTaskOutput({
    tasks,
    repository,
    dataPlane,
    readOutput: async (b, turnId) => {
      const artifacts = artifactPaths.map((rawPath) => {
        const artifact = nativeLocalFileArtifactRef({ binding: b, rawPath, sourceId: turnId })
        assert(artifact, 'Actual declared test artifact required')
        return artifact
      })
      return {
        messages: frames.flatMap((frame) => [
          ...(frame.messages ?? []),
          ...(frame.message ? [frame.message] : [])
        ]),
        artifactRefs: artifacts
      }
    }
  })
  endpoint = await startN8nAgentTaskHttp(tasks, outputs)
  const credential = { kind: 'credential', id: 'nw1-studio-bridge', name: 'Studio bridge test' }
  const credentialsPath = join(directory, 'bridge-credential-private.json')
  writeFileSync(
    credentialsPath,
    JSON.stringify([
      {
        id: credential.id,
        name: credential.name,
        type: 'httpHeaderAuth',
        data: { name: 'Authorization', value: `Bearer ${endpoint.token}` }
      }
    ]),
    { mode: 0o600 }
  )
  const workflowPath = join(directory, 'workflow-private.json')
  const workflow = sourceScenario
    ? sourceScenario.workflow({ url: endpoint.url, credential }, !!approvalDecision)
    : (approvalDecision ? nativeAgentHumanApprovalWorkflow : nativeAgentProofWorkflow)({
        url: endpoint.url,
        token: endpoint.token,
        credential,
        managedAgentId: testAgent.id
      })
  writeFileSync(workflowPath, JSON.stringify(workflow), { mode: 0o600 })
  const n8nUser = join(directory, 'n8n-user')
  mkdirSync(n8nUser, { mode: 0o700 })
  const log = join(directory, 'n8n-execution-private.log')
  console.log(JSON.stringify({ stage: 'n8n-execute' }))
  assert(
    !readFileSync(workflowPath, 'utf8').includes(endpoint.token),
    'Workflow must contain a credential reference, not the key'
  )
  const result = await executeN8n(workflowPath, n8nUser, log, credentialsPath, workflow.id)
  const snapshot = await page.evaluate(
    (b) =>
      window.api.nativeChat.getQueue(b.agent, b.sessionId, {
        managedAgentId: b.managedAgentId,
        cwd: b.cwd
      }),
    binding
  )
  assert.equal(snapshot.items.length, 1)
  const item = snapshot.items[0]
  assert.equal(item.status, 'completed')
  assert(item.turnId, 'Exact provider turn receipt required')
  const messages = frames.flatMap((frame) => [
    ...(frame.messages ?? []),
    ...(frame.message ? [frame.message] : [])
  ])
  const final = messages.findLast(
    (message) => message.role === 'assistant' && message.turnId === item.turnId
  )
  assert(final, 'Final native message must match the exact native turn')
  const reply = final.blocks
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
  if (sourceScenario) {
    sourceScenario.verify(reply)
  } else {
    assert(reply.includes('NW1-NATIVE-AGENT-OK'))
    assert.equal(readFileSync(join(workspace, 'nw1-proof.txt')).toString(), 'NW1-NATIVE-AGENT-OK\n')
  }
  const materialized = await outputs.materialize({
    executionId: result.executionId,
    nodeId: sourceScenario?.nodeId ?? 'studio-agent',
    requestId: 'first',
    managedAgentId: testAgent.id
  })
  assert(repository.getReference(materialized.resultRef.refId))
  const readableReply = dataPlane.readProviderResultMaterialization(materialized.resultRef)
  assert(readableReply)
  if (sourceScenario) {
    sourceScenario.verify(readableReply)
  } else {
    assert(readableReply.includes('NW1-NATIVE-AGENT-OK'))
  }
  assert.equal(materialized.artifactRefs.length, artifactPaths.length)
  const artifacts = artifactPaths.map((path) => {
    const bytes = readFileSync(join(workspace, path))
    const reference = materialized.artifactRefs.find(
      (ref) => ref.sha256 === `sha256:${hash(bytes)}`
    )
    assert(reference && reference.byteLength === bytes.length)
    return { path, bytes: bytes.length, sha256: hash(bytes) }
  })
  assert.equal(hash(readFileSync(source)), sourceHash)
  receipt.status = 'passed'
  Object.assign(receipt, {
    sessionId: item.binding.sessionId,
    nativeTurnId: item.turnId,
    queueItemId: item.id,
    nativeQueueStatus: item.status,
    n8nExitCode: result.exitCode,
    businessApproval: result.businessApproval,
    bridgeAuth: 'n8n_httpHeaderAuth_credential_reference',
    workflowContainsNoBridgeToken: true,
    materializedResultRef: materialized.resultRef,
    materializedArtifactRefs: materialized.artifactRefs,
    artifacts,
    sourceMigration: sourceScenario?.provenance,
    sourceProfileUnchanged: true,
    hidden: true,
    providerTurns: 1
  })
  console.log(JSON.stringify({ stage: 'passed', directory }))
} catch (error) {
  receipt.status = 'failed'
  receipt.error = error instanceof Error ? error.message : String(error)
  console.error(JSON.stringify({ stage: 'failed', error: receipt.error, directory }))
  process.exitCode = 1
} finally {
  await endpoint?.close()
  await app?.close()
  repository?.close()
  subscription.cleanup()
  writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
}

async function executeN8n(workflowPath, userDirectory, logPath, credentialsPath, workflowId) {
  const node = process.env.N8N_NODE_PATH
  const cli = process.env.N8N_CLI_PATH
  assert(node && cli, 'Pinned isolated n8n runtime required')
  const runtime = await prepareApprovalRuntime(userDirectory)
  const approval = approvalDecision ? runtime : undefined
  const env = runtime.env
  const importedCredential = await runProcess({
    program: node,
    args: [cli, 'import:credentials', `--input=${credentialsPath}`],
    env,
    timeoutMs: 60_000,
    terminationBarrier: true
  })
  assert.equal(importedCredential.code, 0, 'Private n8n bridge credential import failed')
  rmSync(credentialsPath)
  const imported = await runProcess({
    program: node,
    args: [cli, 'import:workflow', `--input=${workflowPath}`],
    timeoutMs: 60_000,
    env,
    terminationBarrier: true
  })
  writeFileSync(`${logPath}.import`, imported.stdout + imported.stderr, { mode: 0o600 })
  assert.equal(imported.code, 0, 'Pinned n8n workflow import failed')
  const result = await runProcess({
    program: node,
    args: [cli, 'execute', `--id=${workflowId}`, '--rawOutput'],
    timeoutMs: 180_000,
    terminationBarrier: true,
    env
  })
  writeFileSync(logPath, result.stdout + result.stderr, { mode: 0o600 })
  if (result.timedOut) {
    throw new Error('n8n_proof_deadline')
  }
  if (result.code !== 0) {
    throw new Error(`n8n_proof_execution_failed:${result.code}`)
  }
  if (!approval) {
    const completed = runtime.read()
    assert.equal(completed.status, 'success')
    return { exitCode: result.code, executionId: completed.id }
  }
  assert.equal(approval.read().status, 'waiting')
  console.log(JSON.stringify({ stage: 'human-wait', decision: approvalDecision }))
  try {
    await approval.start()
    assert.equal(approval.read().status, 'waiting')
    await approval.stop()
    await approval.start()
    assert.equal(approval.read().status, 'waiting')
    const businessApproval = await approval.resume(approvalDecision)
    return {
      exitCode: result.code,
      executionId: businessApproval.executionId,
      businessApproval: { ...businessApproval, waitingSurvivedServiceRestart: true }
    }
  } finally {
    await approval.stop()
  }
}
