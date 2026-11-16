import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import {
  executeAcceptance,
  GATE_ASSERTIONS,
  MANIFEST_SCHEMA,
  STAGE_SCHEMA,
  validateManifest
} from './mac-core-acceptance.mjs'

function fixture() {
  const profile = mkdtempSync(join(tmpdir(), 'studio-mac-core-'))
  const acceptanceRoot = join(profile, 'acceptance')
  mkdirSync(acceptanceRoot)
  const stages = ['agent', 'room', 'workflow'].map((gate) => ({
    id: `${gate}-stage`,
    gate,
    command: 'not-run-in-test',
    providerExecution: gate !== 'agent',
    evidencePath: join(acceptanceRoot, `${gate}.json`)
  }))
  return {
    manifest: {
      schemaVersion: MANIFEST_SCHEMA,
      installedAppPath: join(profile, 'Agent Studio.app'),
      isolatedProfilePath: profile,
      acceptanceRoot,
      receiptPath: join(acceptanceRoot, 'receipt.json'),
      stages
    },
    acceptanceRoot
  }
}

function evidence(stage, generatedAt, overrides = {}) {
  const identities = {
    providers: [{ provider: stage.gate === 'room' ? 'grok' : 'codex' }],
    sessions: [{ provider: 'codex', sessionId: `${stage.gate}-session` }],
    runs: stage.gate === 'workflow' ? [{ runId: 'run-1' }] : [],
    tasks: stage.gate === 'workflow' ? [{ taskId: 'task-1' }] : [],
    artifacts: stage.gate === 'workflow' ? [{ artifactRef: 'artifact-1', sha256: 'abc123' }] : []
  }
  return {
    schemaVersion: STAGE_SCHEMA,
    stageId: stage.id,
    gate: stage.gate,
    generatedAt: new Date(generatedAt).toISOString(),
    status: 'passed',
    assertions: Object.fromEntries(GATE_ASSERTIONS[stage.gate].map((name) => [name, true])),
    identities,
    ...overrides
  }
}

function appIdentityReader(path) {
  return { path, version: 'test', buildVersion: 'test', appAsarSha256: 'fixture' }
}

test('passes only when every core gate has fresh evidence and required identities', async () => {
  const { manifest } = fixture()
  let tick = 10_000
  const receipt = await executeAcceptance(manifest, {
    execute: true,
    executeProviders: true,
    now: () => (tick += 10),
    appIdentityReader,
    runStage: async (stage) => {
      writeFileSync(stage.evidencePath, JSON.stringify(evidence(stage, tick + 1)))
      return { exitCode: 0, stdout: '', stderr: '', error: null }
    }
  })
  assert.equal(receipt.status, 'passed')
  assert.deepEqual(receipt.skippedCoreStages, [])
  assert.equal(receipt.gates.workflow.identities.artifacts[0].artifactRef, 'artifact-1')
})

test('provider stages stay skipped without the explicit provider execution flag', async () => {
  const { manifest } = fixture()
  let calls = 0
  let tick = 20_000
  const receipt = await executeAcceptance(manifest, {
    execute: true,
    executeProviders: false,
    now: () => (tick += 10),
    appIdentityReader,
    runStage: async (stage) => {
      calls += 1
      writeFileSync(stage.evidencePath, JSON.stringify(evidence(stage, tick + 1)))
      return { exitCode: 0, stdout: '', stderr: '', error: null }
    }
  })
  assert.equal(calls, 1)
  assert.equal(receipt.status, 'failed')
  assert.deepEqual(receipt.skippedCoreStages.sort(), ['room-stage', 'workflow-stage'])
})

test('plan mode executes no stages and cannot report success', async () => {
  const { manifest } = fixture()
  let calls = 0
  const receipt = await executeAcceptance(manifest, {
    execute: false,
    executeProviders: false,
    now: () => 25_000,
    appIdentityReader,
    runStage: async () => {
      calls += 1
      return { exitCode: 0, stdout: '', stderr: '', error: null }
    }
  })
  assert.equal(calls, 0)
  assert.equal(receipt.status, 'failed')
  assert.equal(receipt.skippedCoreStages.length, 3)
})

test('fails closed when a required assertion is absent', async () => {
  const { manifest } = fixture()
  let tick = 30_000
  const receipt = await executeAcceptance(manifest, {
    execute: true,
    executeProviders: true,
    now: () => (tick += 10),
    appIdentityReader,
    runStage: async (stage) => {
      const stageEvidence = evidence(stage, tick + 1)
      if (stage.gate === 'room') {
        stageEvidence.assertions.revokedGrantRejected = false
      }
      writeFileSync(stage.evidencePath, JSON.stringify(stageEvidence))
      return { exitCode: 0, stdout: '', stderr: '', error: null }
    }
  })
  assert.equal(receipt.status, 'failed')
  assert.deepEqual(receipt.gates.room.missingAssertions, ['revokedGrantRejected'])
})

test('fails closed when a command exits zero but its evidence is stale', async () => {
  const { manifest } = fixture()
  let tick = 40_000
  const receipt = await executeAcceptance(manifest, {
    execute: true,
    executeProviders: true,
    now: () => (tick += 10),
    appIdentityReader,
    runStage: async (stage) => {
      writeFileSync(stage.evidencePath, JSON.stringify(evidence(stage, 1)))
      return { exitCode: 0, stdout: '', stderr: '', error: null }
    }
  })
  assert.equal(receipt.status, 'failed')
  assert.match(receipt.stages[0].reason, /stale/)
})

test('fails closed when a stage names a runner this repo does not install', () => {
  const { manifest } = fixture()
  manifest.stages[1].command = 'pnpm'
  manifest.stages[1].args = ['exec', 'definitely-not-an-installed-runner', 'canary.ts']
  assert.throws(
    () => validateManifest(manifest),
    /stage room-stage runs 'pnpm exec definitely-not-an-installed-runner'/
  )
})

test('ships an example manifest whose stage runners all resolve', () => {
  const example = JSON.parse(
    readFileSync(new URL('./mac-core-acceptance.example.json', import.meta.url), 'utf8')
  )
  assert.doesNotThrow(() => validateManifest(example))
  // The regression this guards: a runner that is not a dependency of this repo at all made the
  // room and workflow stages die inside pnpm instead of failing the gate with a named stage.
  const runners = example.stages
    .filter((stage) => stage.command === 'pnpm' && stage.args?.[0] === 'exec')
    .map((stage) => stage.args[1])
  assert.deepEqual(runners, ['jiti', 'jiti'])
})
