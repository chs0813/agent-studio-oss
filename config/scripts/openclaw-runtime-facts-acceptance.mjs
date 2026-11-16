import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { OpenClawAcpSessionAdapter } from '../../src/main/native-session/openclaw-acp.ts'
import { spawnNativeSessionProcess } from '../../src/main/native-session/native-session-process.ts'
import { nativeAcceptanceMemoryEnv } from './native-acceptance-memory-env.mjs'
import { studioDiagnosticErrorCode } from '../../src/main/observability/studio-diagnostic-fields.ts'
import { redactString } from '../../src/main/observability/redactor.ts'

const model = process.argv[2]?.trim()
assert.ok(model, 'Pass an existing OpenClaw allowed model')
const directory = mkdtempSync(join(tmpdir(), 'agent-studio-openclaw-report-'))
const exits = []
let launches = 0
const adapter = new OpenClawAcpSessionAdapter({
  spawnProcess(program, args, options) {
    const child = spawnNativeSessionProcess(program, args, {
      ...options,
      env: nativeAcceptanceMemoryEnv(options.env)
    })
    launches += 1
    exits.push(
      new Promise((resolve) => {
        child.once('close', (code, signal) => resolve({ pid: child.pid, code, signal }))
      })
    )
    return child
  }
})
let observation = { status: 'failed', directory, providerTurnsRun: 0 }
try {
  assert.equal(adapter.getRuntimeFacts('missing-report-session'), null)
  assert.equal(launches, 0)
  const created = await adapter.createSession({
    agent: 'openclaw',
    managedAgentId: `managed-agent-${randomUUID()}`,
    sessionId: '',
    cwd: directory,
    model
  })
  const facts = adapter.getRuntimeFacts(created.runtimeSessionId)
  assert.equal(facts?.sessionId, created.runtimeSessionId)
  assert.equal(facts?.source, 'sessions.patch')
  assert.ok(facts?.model)
  assert.ok(facts?.modelProvider)
  assert.equal(facts?.approvalPolicy, null)
  assert.equal(facts?.sandbox, null)
  const launchesAfterCreate = launches
  assert.equal(adapter.getRuntimeFacts('other-report-session'), null)
  assert.equal(adapter.getRuntimeFacts(created.runtimeSessionId)?.model, facts.model)
  assert.equal(launches, launchesAfterCreate)
  observation = {
    status: 'passed',
    directory,
    selectedModel: model,
    facts,
    acpLaunches: launches,
    providerTurnsRun: 0,
    finalUpstreamModel: null
  }
} catch (error) {
  observation.errorCode = studioDiagnosticErrorCode(
    error,
    'openclaw_runtime_report_acceptance_failed'
  )
  observation.detail = redactString(error instanceof Error ? error.message : String(error)).slice(
    0,
    1200
  )
  process.exitCode = 1
} finally {
  await adapter.close()
  let timer
  const closed = await Promise.race([
    Promise.all(exits),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), 5000)
    })
  ])
  clearTimeout(timer)
  observation.ownedAcpChildrenClosed = closed
  writeFileSync(join(directory, 'observed.json'), `${JSON.stringify(observation, null, 2)}\n`)
  console.log(JSON.stringify(observation, null, 2))
  assert.notEqual(closed, null, 'Owned ACP child close was not confirmed')
}
