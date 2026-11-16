import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { GrokAcpSessionAdapter } from '../../src/main/native-session/grok-acp.ts'
import { spawnNativeSessionProcess } from '../../src/main/native-session/native-session-process.ts'
import { nativeAcceptanceMemoryEnv } from './native-acceptance-memory-env.mjs'

const directory = mkdtempSync(join(tmpdir(), 'agent-studio-grok-report-'))
const exits = []
let launches = 0
const adapter = new GrokAcpSessionAdapter({
  sandboxProfile: 'read-only',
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
    agent: 'grok',
    sessionId: '',
    cwd: directory,
    model: 'agent-gateway-auto'
  })
  const facts = adapter.getRuntimeFacts(created.runtimeSessionId)
  assert.equal(facts?.source, 'session.summary')
  assert.equal(facts?.sessionId, created.runtimeSessionId)
  assert.equal(facts?.model, 'agent-gateway/auto')
  assert.equal(facts?.modelProvider, null)
  assert.equal(facts?.approvalPolicy, null)
  assert.equal(facts?.sandbox, null)
  const launchesAfterCreation = launches
  const restarted = new GrokAcpSessionAdapter()
  try {
    assert.equal(restarted.getRuntimeFacts(created.runtimeSessionId)?.model, facts.model)
    assert.equal(adapter.getRuntimeFacts('other-report-session'), null)
    assert.equal(launches, launchesAfterCreation)
  } finally {
    await restarted.close()
  }
  observation = {
    status: 'passed',
    directory,
    facts,
    launches,
    providerTurnsRun: 0,
    finalUpstreamModel: null,
    restartReadOnly: true
  }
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
  observation.ownedChildrenClosed = closed
  writeFileSync(join(directory, 'observed.json'), `${JSON.stringify(observation, null, 2)}\n`)
  console.log(JSON.stringify(observation, null, 2))
  assert.notEqual(closed, null, 'Owned provider child close was not confirmed')
}
