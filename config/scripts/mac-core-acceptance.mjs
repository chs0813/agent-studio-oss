#!/usr/bin/env node

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

const MANIFEST_SCHEMA = 'agent-studio-mac-core-acceptance-manifest.v1'
const STAGE_SCHEMA = 'agent-studio-mac-core-acceptance-stage.v1'
const RECEIPT_SCHEMA = 'agent-studio-mac-core-acceptance-receipt.v1'

const GATE_ASSERTIONS = {
  agent: [
    'directoryVisible',
    'historyVisible',
    'identityVisible',
    'sessionRestored',
    'liveSendReceipt'
  ],
  room: [
    'twoManagedAgents',
    'mentionReply',
    'agentToAgent',
    'revokedGrantRejected',
    'coldRestartConsistent'
  ],
  workflow: [
    'definitionCreatedInUi',
    'artifactProduced',
    'approvalPendingAfterRestart',
    'approvalGranted',
    'downstreamConsumedSameArtifact',
    'failureRecoveryVisible'
  ]
}

function fail(message) {
  throw new Error(message)
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function assertInside(root, candidate, label) {
  const rootPath = resolve(root)
  const candidatePath = resolve(candidate)
  const childPath = relative(rootPath, candidatePath)
  if (
    childPath === '' ||
    (!childPath.startsWith(`..${sep}`) && childPath !== '..' && !isAbsolute(childPath))
  ) {
    return candidatePath
  }
  fail(`${label} must be inside acceptanceRoot`)
}

function validateProfile(profilePath) {
  const resolvedProfile = resolve(profilePath)
  const realProfiles = [
    join(homedir(), 'Library', 'Application Support', 'agent-studio'),
    join(homedir(), 'Library', 'Application Support', 'orca')
  ].map((profile) => resolve(profile))
  if (
    realProfiles.some(
      (profile) => resolvedProfile === profile || resolvedProfile.startsWith(`${profile}${sep}`)
    )
  ) {
    fail('isolatedProfilePath must not be the real Agent Studio or Orca profile')
  }
  return resolvedProfile
}

/**
 * `pnpm exec` resolves a workspace bin first and then PATH. The Mac core gate once named a runner
 * that is not a dependency of this repo at all, so the room and workflow stages died inside pnpm
 * with ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL instead of reporting which stage could not run.
 * Resolving here turns that into a named, fail-closed manifest error.
 */
function resolveExecutable(bin) {
  const local = join(process.cwd(), 'node_modules', '.bin', bin)
  if (existsSync(local)) {
    return local
  }
  for (const entry of (process.env.PATH ?? '').split(delimiter)) {
    if (entry !== '' && existsSync(join(entry, bin))) {
      return join(entry, bin)
    }
  }
  return null
}

function assertStageCommandResolvable(stage) {
  if (stage.command !== 'pnpm' || !Array.isArray(stage.args) || stage.args[0] !== 'exec') {
    return
  }
  const bin = stage.args[1]
  if (typeof bin !== 'string' || bin === '' || bin.startsWith('-')) {
    return
  }
  if (resolveExecutable(bin) === null) {
    fail(
      `stage ${stage.id} runs 'pnpm exec ${bin}', but '${bin}' is not installed ` +
        `(no node_modules/.bin/${bin} and not on PATH)`
    )
  }
}

export function validateManifest(input) {
  if (!isRecord(input) || input.schemaVersion !== MANIFEST_SCHEMA) {
    fail(`manifest.schemaVersion must be ${MANIFEST_SCHEMA}`)
  }
  for (const key of ['installedAppPath', 'isolatedProfilePath', 'acceptanceRoot', 'receiptPath']) {
    if (typeof input[key] !== 'string' || input[key].trim() === '') {
      fail(`manifest.${key} is required`)
    }
  }
  if (!Array.isArray(input.stages) || input.stages.length === 0) {
    fail('manifest.stages is required')
  }

  const isolatedProfilePath = validateProfile(input.isolatedProfilePath)
  const acceptanceRoot = assertInside(isolatedProfilePath, input.acceptanceRoot, 'acceptanceRoot')
  const receiptPath = assertInside(acceptanceRoot, input.receiptPath, 'receiptPath')
  const ids = new Set()
  const stages = input.stages.map((stage) => {
    if (!isRecord(stage)) {
      fail('each stage must be an object')
    }
    if (typeof stage.id !== 'string' || stage.id.trim() === '') {
      fail('stage.id is required')
    }
    if (ids.has(stage.id)) {
      fail(`duplicate stage id: ${stage.id}`)
    }
    ids.add(stage.id)
    if (!Object.hasOwn(GATE_ASSERTIONS, stage.gate)) {
      fail(`invalid gate for stage ${stage.id}`)
    }
    if (typeof stage.command !== 'string' || stage.command.trim() === '') {
      fail(`stage ${stage.id} command is required`)
    }
    if (stage.args !== undefined && !Array.isArray(stage.args)) {
      fail(`stage ${stage.id} args must be an array`)
    }
    assertStageCommandResolvable(stage)
    if (stage.env !== undefined && !isRecord(stage.env)) {
      fail(`stage ${stage.id} env must be an object`)
    }
    if (typeof stage.evidencePath !== 'string' || stage.evidencePath.trim() === '') {
      fail(`stage ${stage.id} evidencePath is required`)
    }
    const evidencePath = assertInside(
      acceptanceRoot,
      stage.evidencePath,
      `stage ${stage.id} evidencePath`
    )
    return {
      id: stage.id,
      gate: stage.gate,
      command: stage.command,
      args: stage.args ?? [],
      env: stage.env ?? {},
      providerExecution: stage.providerExecution === true,
      evidencePath
    }
  })

  return {
    schemaVersion: MANIFEST_SCHEMA,
    installedAppPath: resolve(input.installedAppPath),
    isolatedProfilePath,
    acceptanceRoot,
    receiptPath,
    stages
  }
}

function readBundleValue(infoPlist, key) {
  const result = spawnSync('plutil', ['-extract', key, 'raw', '-o', '-', infoPlist], {
    encoding: 'utf8'
  })
  return result.status === 0 ? result.stdout.trim() : null
}

export function readInstalledAppIdentity(installedAppPath) {
  const infoPlist = join(installedAppPath, 'Contents', 'Info.plist')
  const appAsar = join(installedAppPath, 'Contents', 'Resources', 'app.asar')
  if (!existsSync(infoPlist) || !existsSync(appAsar)) {
    fail('installed app is missing Info.plist or app.asar')
  }
  const hash = spawnSync('shasum', ['-a', '256', appAsar], { encoding: 'utf8' })
  if (hash.status !== 0) {
    fail('failed to hash installed app.asar')
  }
  return {
    path: installedAppPath,
    version: readBundleValue(infoPlist, 'CFBundleShortVersionString'),
    buildVersion: readBundleValue(infoPlist, 'CFBundleVersion'),
    appAsarSha256: hash.stdout.trim().split(/\s+/)[0]
  }
}

function runCommand(stage, baseEnv) {
  return new Promise((resolveRun) => {
    const child = spawn(stage.command, stage.args, {
      cwd: process.cwd(),
      env: { ...baseEnv, ...stage.env, ORCA_BACKGROUND_LAUNCH: '1' },
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('error', (error) =>
      resolveRun({ exitCode: null, stdout, stderr, error: error.message })
    )
    child.on('close', (exitCode) => resolveRun({ exitCode, stdout, stderr, error: null }))
  })
}

function validateStageEvidence(stage, evidence, startedAt) {
  if (!isRecord(evidence) || evidence.schemaVersion !== STAGE_SCHEMA) {
    fail(`stage ${stage.id} evidence schema mismatch`)
  }
  if (evidence.stageId !== stage.id || evidence.gate !== stage.gate) {
    fail(`stage ${stage.id} evidence identity mismatch`)
  }
  if (evidence.status !== 'passed') {
    fail(`stage ${stage.id} evidence did not pass`)
  }
  if (!isRecord(evidence.assertions) || !isRecord(evidence.identities)) {
    fail(`stage ${stage.id} evidence assertions and identities are required`)
  }
  const generatedAt = Date.parse(evidence.generatedAt)
  if (!Number.isFinite(generatedAt) || generatedAt < startedAt) {
    fail(`stage ${stage.id} evidence is stale`)
  }
  return evidence
}

function compactOutput(text) {
  const lines = text.trim().split('\n')
  return lines.slice(-20).join('\n').slice(-8_000)
}

function mergeIdentities(evidenceList) {
  const merged = { providers: [], sessions: [], runs: [], tasks: [], artifacts: [] }
  for (const evidence of evidenceList) {
    for (const key of Object.keys(merged)) {
      const values = Array.isArray(evidence.identities[key]) ? evidence.identities[key] : []
      for (const value of values) {
        const signature = JSON.stringify(value)
        if (!merged[key].some((existing) => JSON.stringify(existing) === signature)) {
          merged[key].push(value)
        }
      }
    }
  }
  return merged
}

function evaluateGate(gate, stageResults) {
  const passedEvidence = stageResults
    .filter((stage) => stage.gate === gate && stage.status === 'passed')
    .map((stage) => stage.evidence)
  const assertions = Object.fromEntries(
    GATE_ASSERTIONS[gate].map((name) => [
      name,
      passedEvidence.some((evidence) => evidence.assertions[name] === true)
    ])
  )
  const identities = mergeIdentities(passedEvidence)
  const missing = Object.entries(assertions)
    .filter(([, passed]) => !passed)
    .map(([name]) => name)
  const identityMissing =
    identities.providers.length === 0 ||
    identities.sessions.length === 0 ||
    (gate === 'workflow' &&
      (identities.runs.length === 0 ||
        identities.tasks.length === 0 ||
        identities.artifacts.length === 0))
  return {
    status: missing.length === 0 && !identityMissing ? 'passed' : 'failed',
    assertions,
    missingAssertions: missing,
    identityMissing,
    identities
  }
}

export async function executeAcceptance(manifestInput, options = {}) {
  const manifest = validateManifest(manifestInput)
  const runStage = options.runStage ?? runCommand
  const now = options.now ?? (() => Date.now())
  const appIdentityReader = options.appIdentityReader ?? readInstalledAppIdentity
  mkdirSync(manifest.acceptanceRoot, { recursive: true })
  const app = appIdentityReader(manifest.installedAppPath)
  const stageResults = []

  for (const stage of manifest.stages) {
    if (!options.execute) {
      stageResults.push({
        id: stage.id,
        gate: stage.gate,
        status: 'skipped',
        reason: 'execute_not_enabled'
      })
      continue
    }
    if (stage.providerExecution && !options.executeProviders) {
      stageResults.push({
        id: stage.id,
        gate: stage.gate,
        status: 'skipped',
        reason: 'provider_execution_not_enabled'
      })
      continue
    }
    const startedAt = now()
    const result = await runStage(stage, {
      ...process.env,
      ORCA_ACCEPTANCE_APP: manifest.installedAppPath,
      ORCA_ACCEPTANCE_DATA_DIR: manifest.isolatedProfilePath,
      ORCA_ACCEPTANCE_ROOT: manifest.acceptanceRoot,
      ORCA_ACCEPTANCE_STAGE_RECEIPT: stage.evidencePath
    })
    if (result.exitCode !== 0) {
      stageResults.push({
        id: stage.id,
        gate: stage.gate,
        status: 'failed',
        reason: result.error ?? `exit_${result.exitCode}`,
        stdoutTail: compactOutput(result.stdout ?? ''),
        stderrTail: compactOutput(result.stderr ?? '')
      })
      continue
    }
    try {
      const evidence = validateStageEvidence(
        stage,
        JSON.parse(readFileSync(stage.evidencePath, 'utf8')),
        startedAt
      )
      stageResults.push({ id: stage.id, gate: stage.gate, status: 'passed', evidence })
    } catch (error) {
      stageResults.push({
        id: stage.id,
        gate: stage.gate,
        status: 'failed',
        reason: error instanceof Error ? error.message : String(error)
      })
    }
  }

  const gates = Object.fromEntries(
    Object.keys(GATE_ASSERTIONS).map((gate) => [gate, evaluateGate(gate, stageResults)])
  )
  const skippedCoreStages = stageResults
    .filter((stage) => stage.status === 'skipped')
    .map((stage) => stage.id)
  const status =
    skippedCoreStages.length === 0 && Object.values(gates).every((gate) => gate.status === 'passed')
      ? 'passed'
      : 'failed'
  const receipt = {
    schemaVersion: RECEIPT_SCHEMA,
    generatedAt: new Date(now()).toISOString(),
    status,
    app,
    isolatedProfilePath: manifest.isolatedProfilePath,
    skippedCoreStages,
    stages: stageResults,
    gates
  }
  writeFileSync(manifest.receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
  return receipt
}

async function main() {
  const { values } = parseArgs({
    options: {
      manifest: { type: 'string' },
      execute: { type: 'boolean', default: false },
      'execute-providers': { type: 'boolean', default: false }
    }
  })
  if (!values.manifest) {
    fail('Require --manifest <path>')
  }
  const manifest = JSON.parse(readFileSync(resolve(values.manifest), 'utf8'))
  const receipt = await executeAcceptance(manifest, {
    execute: values.execute,
    executeProviders: values['execute-providers']
  })
  console.log(JSON.stringify(receipt))
  if (receipt.status !== 'passed') {
    process.exitCode = 2
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null
if (import.meta.url === invokedPath) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}

export { GATE_ASSERTIONS, MANIFEST_SCHEMA, RECEIPT_SCHEMA, STAGE_SCHEMA }
