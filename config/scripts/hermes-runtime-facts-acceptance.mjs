import assert from 'node:assert/strict'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { HermesGatewayAdapter } from '../../src/main/native-session/hermes-gateway.ts'
import { spawnNativeSessionProcess } from '../../src/main/native-session/native-session-process.ts'
import { nativeAcceptanceMemoryEnv } from './native-acceptance-memory-env.mjs'
import { nativeSessionHome } from '../../src/main/native-session/native-session-owner.ts'
import { studioDiagnosticErrorCode } from '../../src/main/observability/studio-diagnostic-fields.ts'
import { redactString } from '../../src/main/observability/redactor.ts'

const directory = mkdtempSync(join(tmpdir(), 'agent-studio-hermes-report-'))
const installedHome = nativeSessionHome('hermes')
const runtimeDirectory = realpathSync(join(installedHome, 'tools'))
const installationRoot = realpathSync(join(installedHome, 'hermes-agent'))
const launcherNames =
  process.platform === 'win32'
    ? ['hermes.exe', 'hermes.cmd', 'hermes-acp.exe', 'hermes-acp.cmd']
    : ['hermes', 'hermes-acp']
const launcherPaths = launcherNames
  .map((name) => join(installationRoot, '.hermes', 'bin', name))
  .filter((path) => existsSync(path))
assert.ok(launcherPaths.length >= 2, 'Installed Hermes launchers missing')
const launchersBefore = launcherPaths.map((path) => readFileSync(path))
for (const name of ['installs', 'tools']) {
  const installed = join(installedHome, name)
  assert.ok(existsSync(installed), `Existing Hermes ${name} missing`)
  symlinkSync(installed, join(directory, name), process.platform === 'win32' ? 'junction' : 'dir')
}
let launches = 0
let stderr = ''
function createAdapter() {
  return new HermesGatewayAdapter({
    hermesHome: directory,
    portTimeoutMs: 20_000,
    requestTimeoutMs: 20_000,
    spawnProcess: (program, args, options) => {
      launches += 1
      const child = spawnNativeSessionProcess(program, args, {
        ...options,
        env: {
          ...nativeAcceptanceMemoryEnv(options.env ?? {}),
          // User data is isolated; the installed runtime must never acquire a temporary alias.
          HERMES_RUNTIME_DIR: runtimeDirectory,
          HERMES_DISABLE_LAZY_INSTALLS: '1'
        }
      })
      child.stderr.on('data', (chunk) => {
        stderr = (stderr + String(chunk)).slice(-4000)
      })
      return child
    }
  })
}
let adapter = createAdapter()
let observation
let observedSessionId
let phase = 'create'
try {
  assert.equal(adapter.getRuntimeFacts('unopened'), null)
  assert.equal(launches, 0)
  const created = await adapter.createSession({ agent: 'hermes', sessionId: 'new-observation' })
  const binding = { agent: 'hermes', sessionId: created.providerSessionId }
  observedSessionId = binding.sessionId
  const creationFacts = adapter.getRuntimeFacts(binding.sessionId)
  assert.equal(creationFacts?.source, 'session.create')
  phase = 'resume'
  await adapter.resume(binding)
  assert.equal(adapter.getRuntimeFacts(binding.sessionId)?.source, 'session.create')
  await adapter.close()
  for (const [index, path] of launcherPaths.entries()) {
    assert.deepEqual(
      readFileSync(path),
      launchersBefore[index],
      'Acceptance changed installed launcher'
    )
  }
  assert.equal(adapter.getRuntimeFacts(binding.sessionId), null)
  adapter = createAdapter()
  phase = 'cold-resume'
  await adapter.resume(binding)
  const beforeRead = launches
  const facts = adapter.getRuntimeFacts(binding.sessionId)
  assert.equal(facts?.sessionId, binding.sessionId)
  assert.equal(facts?.source, 'session.resume')
  assert.equal(facts?.approvalPolicy, null)
  assert.equal(facts?.sandbox, null)
  assert.equal(adapter.getRuntimeFacts('other-session'), null)
  assert.equal(launches, beforeRead)
  observation = { status: 'passed', creationFacts, facts, launches, providerTurnsRun: 0, directory }
} catch (error) {
  observation = {
    status: 'failed',
    phase,
    errorCode: studioDiagnosticErrorCode(error, 'hermes_observation_failed'),
    error: error instanceof Error ? redactString(error.message).slice(0, 400) : null,
    stderr: redactString(stderr).slice(-1600),
    errorType: error instanceof Error ? error.name : 'UnknownError',
    launches,
    providerTurnsRun: 0,
    directory
  }
  process.exitCode = 1
} finally {
  await adapter.close()
  observation.closedReportCleared = observedSessionId
    ? adapter.getRuntimeFacts(observedSessionId) === null
    : null
  writeFileSync(join(directory, 'observed.json'), JSON.stringify(observation, null, 2))
  console.log(JSON.stringify(observation))
}
