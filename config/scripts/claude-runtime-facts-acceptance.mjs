import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { NativeCliSessionAdapter } from '../../src/main/native-session/native-cli-session.ts'
import { studioDiagnosticErrorCode } from '../../src/main/observability/studio-diagnostic-fields.ts'
import { redactString } from '../../src/main/observability/redactor.ts'
import { nativeAcceptanceMemoryEnv } from './native-acceptance-memory-env.mjs'

const directory = mkdtempSync(join(tmpdir(), 'agent-studio-claude-report-'))
// A spawn override would bypass the production Gateway launch contract.
// This executable owns its process; preserve that contract and its inherited env.
Object.assign(process.env, nativeAcceptanceMemoryEnv())
const adapter = new NativeCliSessionAdapter('claude')
let observation = { status: 'failed', directory, providerTurnsRequested: 0, providerTurnsRun: 0 }
let timer
const messages = new Map()
const unsubscribe = adapter.onEvent((event) => {
  if (event.message?.role === 'assistant') {
    messages.set(
      event.message.id,
      event.message.blocks
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('')
    )
  }
})
try {
  const created = await adapter.createSession({ agent: 'claude', sessionId: '', cwd: directory })
  const binding = {
    agent: 'claude',
    sessionId: created.runtimeSessionId,
    cwd: directory,
    model: 'agent-gateway-auto'
  }
  assert.equal(adapter.getRuntimeFacts(binding.sessionId), null)
  timer = setTimeout(() => {
    void adapter.abort(binding)
  }, 120_000)
  const receipt = await adapter.sendWithReceipt(
    binding,
    'Reply exactly STUDIO-CLAUDE-REPORT. Do not use tools, read files or perform external actions.',
    {
      beforeSend: () => {
        observation.providerTurnsRequested += 1
      }
    }
  )
  const facts = adapter.getRuntimeFacts(binding.sessionId)
  observation.providerTurnsRun = 1
  observation.receipt = receipt
  observation.facts = facts
  assert.equal(facts?.source, 'system/init')
  assert.equal(facts?.sessionId, binding.sessionId)
  assert.ok(facts?.model)
  assert.equal(facts?.modelProvider, null)
  assert.equal(facts?.sandbox, null)
  assert.equal(adapter.getRuntimeFacts('other-report-session'), null)
  const replyMatched = [...messages.values()].some((text) => text.trim() === 'STUDIO-CLAUDE-REPORT')
  assert.equal(replyMatched, true)
  observation = {
    status: 'passed',
    directory,
    receipt,
    facts,
    replyMatched,
    providerTurnsRequested: observation.providerTurnsRequested,
    providerTurnsRun: 1,
    productionLaunchContract: true,
    finalUpstreamModel: null
  }
} catch (error) {
  observation.errorCode = studioDiagnosticErrorCode(
    error,
    'claude_runtime_report_acceptance_failed'
  )
  observation.detail = redactString(error instanceof Error ? error.message : String(error)).slice(
    0,
    1200
  )
  process.exitCode = 1
} finally {
  clearTimeout(timer)
  unsubscribe()
  await adapter.close()
  writeFileSync(join(directory, 'observed.json'), `${JSON.stringify(observation, null, 2)}\n`)
  console.log(JSON.stringify(observation, null, 2))
}
