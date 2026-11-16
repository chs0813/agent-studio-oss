import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { spawnProcess, runProcess } from '../../src/shared/child-process/run-process.ts'
import { forceTerminateProcessTree } from '../../src/shared/child-process/process-tree-termination.ts'
import { createElectronHomeIsolation } from '../../tests/e2e/helpers/electron-home-isolation.ts'
import { getE2ECompletedOnboardingProfile } from '../../tests/e2e/helpers/e2e-completed-onboarding-profile.ts'
import { prepareRoleTemplateSubscriptionFixture } from './managed-agent-role-template-live-acceptance.mjs'
import { prepareApprovalRuntime } from './n8n-approval-test-runtime.mjs'
import { prepareRegisteredNativeContentWorkflow } from './n8n-registered-native-content-workflow.mjs'
import { executeRegisteredPublicWorkflow } from './n8n-registered-engine-execution.mjs'

const electron = process.env.ELECTRON_EXEC_PATH
const profile = process.env.ORCA_N8N_TEST_AGENT_PROFILE
const pointerFile = process.env.ORCA_N8N_STUDIO_SOURCE_RECEIPT
const node = process.env.N8N_NODE_PATH
const cli = process.env.N8N_CLI_PATH
const humanGate = process.env.ORCA_N8N_PROOF_HUMAN_GATE
assert(!humanGate || humanGate === 'approved', 'This receipt requires the approved delivery case')
const publicApiProof = process.env.ORCA_N8N_PROOF_PUBLIC_API === '1'
assert(!publicApiProof || humanGate === 'approved')
if (
  !electron ||
  !profile ||
  !pointerFile ||
  !node ||
  !cli ||
  process.env.ORCA_BACKGROUND_LAUNCH !== '1'
) {
  throw new Error(
    'Require pinned runtimes, stable Agent profile, readonly source pointer and background launch'
  )
}
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const sourceBytes = readFileSync(profile)
const sourceProfileHash = hash(sourceBytes)
const sourceAgent = JSON.parse(sourceBytes).managedAgentInstances.find(
  (agent) => agent.id === 'installed-codex-ui-seed'
)
assert.equal(sourceAgent?.system, 'codex')
const recoveryDirectory = process.env.ORCA_N8N_REGISTERED_RECOVERY_DIRECTORY
const directory =
  recoveryDirectory || mkdtempSync(join(tmpdir(), 'agent-studio-n8n-registered-host-'))
if (recoveryDirectory) {
  assert(recoveryDirectory.includes('/agent-studio-n8n-registered-host-'))
}
const initialObservationPath = join(directory, 'native-initial-observation.json')
const priorObservation = recoveryDirectory
  ? JSON.parse(readFileSync(initialObservationPath, 'utf8'))
  : null
const userDataDir = join(directory, 'user-data')
const workspace = join(directory, 'workspace')
mkdirSync(userDataDir, { recursive: true })
mkdirSync(workspace, { recursive: true })
const isolation = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: {},
  extraEnv: { ORCA_BACKGROUND_LAUNCH: '1' },
  userDataDir
})
if (!recoveryDirectory) {
  writeFileSync(
    join(userDataDir, 'orca-data.json'),
    JSON.stringify({
      ...getE2ECompletedOnboardingProfile({ hideDemoNotes: true }),
      managedAgentInstances: [
        {
          ...sourceAgent,
          tabId: 'n8n-registered-host-test',
          workspaceId: 'global-floating-terminal',
          workspacePath: workspace,
          providerSession: { key: 'session_id', id: randomUUID() },
          providerSessionLifecycle: 'pending_first_turn'
        }
      ]
    }),
    { mode: 0o600 }
  )
}

const compiled = join(resolve('.'), 'node_modules/.cache/studio-n8n-registered-host')
mkdirSync(compiled, { recursive: true })
const main = join(compiled, 'runtime.cjs')
const preload = join(compiled, 'preload.cjs')
await build({
  entryPoints: ['config/scripts/n8n-registered-native-host-main.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  packages: 'external',
  outfile: main
})
await build({
  entryPoints: ['config/scripts/n8n-native-host-ui-preload.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  outfile: preload
})
writeFileSync(
  join(compiled, 'package.json'),
  JSON.stringify({
    name: 'studio-n8n-native-host-acceptance',
    version: '1.0.0',
    type: 'module',
    main: 'bootstrap.cjs'
  })
)
writeFileSync(
  join(compiled, 'bootstrap.cjs'),
  `const {app}=require('electron'); app.dock?.hide(); const fail=(error)=>{console.error(error);app.exit(1)}; process.on('uncaughtException',fail); process.on('unhandledRejection',fail); try{require('./runtime.cjs')}catch(error){fail(error)}`
)
rmSync(join(directory, 'ready.json'), { force: true })
rmSync(join(userDataDir, 'DevToolsActivePort'), { force: true })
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
const child = spawnProcess({
  program: electron,
  args: [
    ...(process.platform === 'darwin' ? ['--password-store=basic', '--use-mock-keychain'] : []),
    compiled
  ],
  env: {
    ...isolation.env,
    ELECTRON_RUN_AS_NODE: undefined,
    NODE_OPTIONS: undefined,
    ORCA_N8N_REGISTERED_HOST_DIR: directory,
    ORCA_N8N_REGISTERED_HOST_PRELOAD: preload
  },
  stdio: ['ignore', 'pipe', 'pipe']
})
let logs = ''
for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', (chunk) => {
    logs += chunk
    writeFileSync(join(directory, 'host.log'), logs, { mode: 0o600 })
  })
}
const exits = new Promise((resolveExit) => child.once('exit', (code) => resolveExit(code)))
let browser
const pause = () => new Promise((resolvePause) => setTimeout(resolvePause, 150))
const waitFile = async (path, timeoutMs = 60000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`source_host_exited:${child.exitCode}`)
    }
    try {
      return readFileSync(path)
    } catch {}
    await pause()
  }
  throw new Error('source_host_readiness_timeout')
}
try {
  await waitFile(join(directory, 'ready.json'))
  const port = Number(
    (await waitFile(join(userDataDir, 'DevToolsActivePort'))).toString().split('\n')[0]
  )
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  const page = browser
    .contexts()
    .flatMap((context) => context.pages())
    .find((candidate) => candidate.url().startsWith('data:text/html'))
  assert(page, 'Hidden native source page')
  const status = await page.evaluate(() =>
    window.api.n8nNativeHost.configure({ enabled: true, port: 0 })
  )
  assert.equal(status.capabilities.output, true)
  const credentialsPath = join(directory, 'n8n-credential.json')
  const credentials = JSON.parse((await waitFile(credentialsPath)).toString())
  const { workflow, source, prompt } = await prepareRegisteredNativeContentWorkflow({
    pointerFile,
    workspace,
    sourceAgent,
    status,
    credentials,
    directory,
    recoveryDirectory,
    priorObservation,
    humanGate
  })
  const workflowPath = join(directory, 'workflow.json')
  writeFileSync(workflowPath, JSON.stringify(workflow, null, 2))
  const runtime = await prepareApprovalRuntime(join(directory, 'n8n-user'))
  if (!recoveryDirectory) {
    runtime.validateBodyExpressions(workflow)
  }
  for (const [kind, path] of [
    ['credentials', credentialsPath],
    ['workflow', workflowPath]
  ]) {
    if (kind === 'workflow' && publicApiProof) {
      continue
    }
    const imported = await runProcess({
      program: node,
      args: [cli, `import:${kind}`, `--input=${path}`],
      env: runtime.env,
      timeoutMs: 60000,
      terminationBarrier: true
    })
    writeFileSync(join(directory, `n8n-import-${kind}.log`), imported.stdout + imported.stderr, {
      mode: 0o600
    })
    assert.equal(imported.code, 0, `n8n ${kind} import`)
    if (kind === 'credentials') {
      rmSync(credentialsPath)
    }
  }
  let run
  let businessApproval
  let engineProof = null
  if (publicApiProof) {
    ;({ run, businessApproval, engineProof } = await executeRegisteredPublicWorkflow({
      runtime,
      page,
      workflow,
      directory,
      node,
      cli
    }))
  } else {
    const executed = await runProcess({
      program: node,
      args: [cli, 'execute', `--id=${workflow.id}`, '--rawOutput'],
      env: runtime.env,
      timeoutMs: 180000,
      terminationBarrier: true
    })
    writeFileSync(
      join(directory, recoveryDirectory ? 'n8n-recovery.log' : 'n8n-execute.log'),
      executed.stdout + executed.stderr,
      {
        mode: 0o600
      }
    )
    if (!recoveryDirectory) {
      const observed = readFileSync(join(directory, 'native-observation.json'))
      writeFileSync(initialObservationPath, observed, { mode: 0o600 })
    }
    assert.equal(executed.code, 0, 'n8n actual execution')
    businessApproval =
      humanGate && !recoveryDirectory ? await runtime.resumeAfterRestart(humanGate) : null
    run = runtime.read()
  }
  const native = await page.evaluate(() => window.api.n8nNativeHost.getStatus())
  assert.equal(run.status, 'success')
  const runData = run.data.resultData.runData
  const returned = runData['Read native output'].at(-1).data.main[0][0].json.output
  assert.equal(returned.artifactRefs.length, 2)
  for (const reference of returned.artifactRefs) {
    const body = readFileSync(new URL(reference.uri))
    assert.equal(reference.sha256, `sha256:${hash(body)}`)
    assert.equal(reference.byteLength, body.length)
  }
  source.verify(JSON.stringify(returned.valueRefs[0].value))
  const nativeObservation = JSON.parse(
    readFileSync(join(directory, 'native-observation.json'), 'utf8')
  )
  assert.equal(nativeObservation.items.length, 1)
  assert.equal(nativeObservation.items[0].status, 'completed')
  const liveObservation = priorObservation || nativeObservation
  assert.deepEqual(liveObservation.providerTurnIds, [returned.nativeTurnId])
  assert.equal(liveObservation.model, subscription.model)
  if (priorObservation) {
    assert.equal(nativeObservation.items[0].id, priorObservation.items[0].id)
  }
  assert.equal(hash(readFileSync(profile)), sourceProfileHash)
  await page.evaluate(() => window.api.n8nNativeHost.stop())
  writeFileSync(
    join(directory, recoveryDirectory ? 'recovery-receipt.json' : 'receipt.json'),
    JSON.stringify(
      {
        status: 'passed',
        executionId: run.id,
        managedAgentId: sourceAgent.id,
        configuredModelSource: 'unchanged existing native subscription configuration',
        model: subscription.model,
        nativeObservation: liveObservation,
        recoveredWithoutNativeResend: Boolean(recoveryDirectory),
        readOnlyRecoveryOfExecution: workflow.meta.readOnlyRecoveryOfExecution ?? null,
        businessApproval,
        engineProof,
        queueItemId: returned.queueItemId,
        nativeTurnId: returned.nativeTurnId,
        resultRef: returned.resultRef,
        artifactRefs: returned.artifactRefs,
        valueRefs: returned.valueRefs,
        connectionId: native.connectionId,
        sourceProfileUnchanged: true,
        source: source.provenance,
        derivedPromptSha256: hash(prompt),
        originalStore: true,
        originalAdapters: true,
        registeredIpcAndHost: true,
        appBuildOrPackage: false,
        installedAppUpdated: false,
        hidden: JSON.parse(readFileSync(join(directory, 'ready.json'), 'utf8')).hidden
      },
      null,
      2
    )
  )
  process.stdout.write(`${JSON.stringify({ status: 'passed', directory })}\n`)
} catch (error) {
  writeFileSync(
    join(directory, recoveryDirectory ? 'recovery-receipt.json' : 'receipt.json'),
    JSON.stringify(
      {
        status: 'failed',
        error: error.message,
        sourceProfileUnchanged: hash(readFileSync(profile)) === sourceProfileHash
      },
      null,
      2
    )
  )
  process.stderr.write(`${JSON.stringify({ status: 'failed', directory, error: error.message })}\n`)
  process.exitCode = 1
} finally {
  await browser?.close()
  if (child.exitCode === null) {
    child.kill('SIGTERM')
    const closed = await Promise.race([
      exits.then(() => true),
      new Promise((resolveWait) => setTimeout(() => resolveWait(false), 3000))
    ])
    if (!closed) {
      await forceTerminateProcessTree(child)
    }
  }
  subscription.cleanup()
  rmSync(join(directory, 'n8n-credential.json'), { force: true })
}
