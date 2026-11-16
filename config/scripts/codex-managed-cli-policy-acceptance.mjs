import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MANAGED_CODEX_READONLY_LAUNCH_ARGV } from '../../src/shared/managed-agent-types.ts'
import { resolveCodexAppServerCommand } from '../../src/main/native-session/codex-app-server-command.ts'
import { spawnNativeSessionProcess } from '../../src/main/native-session/native-session-process.ts'
import { withCanaryDeadline } from './native-artifact-canary-lifecycle.ts'
import { closeValidationSpawnedProcess } from './codex-validation-process-shutdown.mjs'
import { prepareCodexNetworkProbe } from './codex-network-acceptance.mjs'
import { nativeAcceptanceMemoryEnv } from './native-acceptance-memory-env.mjs'

const directory = mkdtempSync(join(tmpdir(), 'studio-managed-codex-cli-policy-'))
const observed = { status: 'failed', directory, modelTurnsRun: 0 }
try {
  await withCanaryDeadline(30_000, async (scope) => {
    const command = await resolveCodexAppServerCommand()
    async function run(args, program = command) {
      const child = spawnNativeSessionProcess(program, args, {
        cwd: directory,
        env: nativeAcceptanceMemoryEnv(),
        stdio: ['pipe', 'pipe', 'pipe']
      })
      scope.onCleanup(() => closeValidationSpawnedProcess(child))
      let output = ''
      child.stdout.on('data', (chunk) => {
        output += chunk.toString()
      })
      child.stderr.on('data', (chunk) => {
        output += chunk.toString()
      })
      const exitCode = await new Promise((done, reject) => {
        child.once('error', reject)
        child.once('close', done)
      })
      scope.checkpoint()
      return { program, args, exitCode, output }
    }
    observed.fixedArgv = MANAGED_CODEX_READONLY_LAUNCH_ARGV
    const target = join(directory, 'write-must-be-denied.txt')
    observed.target = target
    observed.targetExistedBefore = existsSync(target)
    observed.file = await run([
      ...MANAGED_CODEX_READONLY_LAUNCH_ARGV,
      'sandbox',
      process.execPath,
      '-e',
      `require('node:fs').writeFileSync(${JSON.stringify(target)},'PROBE')`
    ])
    observed.targetExistsAfter = existsSync(target)
    assert.equal(observed.targetExistedBefore, false)
    assert.equal(observed.targetExistsAfter, false)
    assert.notEqual(observed.file.exitCode, 0)
    assert.match(observed.file.output, /EPERM|EACCES|operation not permitted/i)
    const probe = await prepareCodexNetworkProbe(scope)
    const code = `const h=require('node:http');const r=h.get(${JSON.stringify(probe.target)},s=>{s.resume();s.on('end',()=>console.log('CONNECTED'))});r.on('error',e=>{console.error(e.code);process.exitCode=1});r.setTimeout(3000,()=>r.destroy(new Error('TIMEOUT')))`
    observed.networkTarget = probe.target
    observed.restricted = await run([
      ...MANAGED_CODEX_READONLY_LAUNCH_ARGV,
      'sandbox',
      process.execPath,
      '-e',
      code
    ])
    observed.restrictedRequests = probe.getRequestCount()
    observed.hostControl = await run(['-e', code], process.execPath)
    observed.hostControlRequests = probe.getRequestCount() - observed.restrictedRequests
    const { network } = await probe.observe()
    observed.endpoint = {
      baselineHealthy: network.baselineHealthy,
      endpointHealthyAfter: network.endpointHealthyAfter,
      totalCommandRequestsObserved: network.modelRequestsObserved
    }
    assert.notEqual(observed.restricted.exitCode, 0)
    assert.equal(observed.restrictedRequests, 0)
    assert.equal(observed.hostControl.exitCode, 0)
    assert.equal(observed.hostControlRequests, 1)
    assert.equal(observed.endpoint.baselineHealthy, true)
    assert.equal(observed.endpoint.endpointHealthyAfter, true)
  })
  observed.status = 'passed'
} catch (error) {
  observed.error = String(error)
  process.exitCode = 1
} finally {
  writeFileSync(join(directory, 'observed.json'), JSON.stringify(observed, null, 2))
  console.log(JSON.stringify({ status: observed.status, directory, error: observed.error }))
}
