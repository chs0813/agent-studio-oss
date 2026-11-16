import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnProcess, runProcess } from '../../src/shared/child-process/run-process.ts'
import { forceTerminateProcessTree } from '../../src/shared/child-process/process-tree-termination.ts'
import { createOwnedProcessMetrics } from './n8n-owned-process-metrics.mjs'

assert(['darwin', 'linux'].includes(process.platform), 'This baseline measures a local POSIX host')
const directory = mkdtempSync(join(tmpdir(), 'agent-studio-n8n-baseline-'))
const userDirectory = join(directory, 'user-data')
mkdirSync(userDirectory, { mode: 0o700 })
const port = await freePort()
const brokerPort = await freePort()
assert(process.env.N8N_NODE_PATH && process.env.N8N_CLI_PATH, 'Pinned runtime required')
const startedAt = performance.now()
const child = spawnProcess({
  program: process.env.N8N_NODE_PATH,
  args: [process.env.N8N_CLI_PATH, 'start'],
  detached: true,
  env: {
    PATH: process.env.PATH,
    HOME: userDirectory,
    N8N_USER_FOLDER: userDirectory,
    N8N_HOST: '127.0.0.1',
    N8N_LISTEN_ADDRESS: '127.0.0.1',
    N8N_PORT: String(port),
    N8N_RUNNERS_BROKER_PORT: String(brokerPort),
    N8N_RUNNERS_BROKER_LISTEN_ADDRESS: '127.0.0.1',
    N8N_DIAGNOSTICS_ENABLED: 'false',
    N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
    N8N_TEMPLATES_ENABLED: 'false',
    N8N_PERSONALIZATION_ENABLED: 'false',
    N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS: 'true',
    N8N_LOG_LEVEL: 'warn'
  }
})
const output = []
let outputBytes = 0
const capture = (chunk) => {
  outputBytes += chunk.length
  if (outputBytes <= 1024 * 1024) {
    output.push(chunk)
  }
}
child.stdout.on('data', capture)
child.stderr.on('data', capture)
child.stdout.on('error', () => {})
child.stderr.on('error', () => {})
const exited = new Promise((resolve, reject) => {
  child.once('exit', (code) => resolve(code))
  child.once('error', reject)
})
const metrics = createOwnedProcessMetrics({
  pid: child.pid,
  readTable: () => runProcess({ program: 'ps', args: ['-eo', 'pid=,ppid=,rss=,time=,comm='] })
})
const receipt = {
  status: 'running',
  directory,
  platform: process.platform,
  version: '2.41.7',
  nodeVersion: '24.19.0',
  scope: 'isolated local n8n service including descendants',
  samples: metrics.samples
}
console.log(JSON.stringify({ stage: 'start', directory }))
let ownedPids = []
try {
  let ready = false
  while (performance.now() - startedAt < 60_000) {
    if (child.exitCode !== null) {
      throw new Error(`n8n_service_exited:${child.exitCode}`)
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/healthz/readiness`, {
        signal: AbortSignal.timeout(1000)
      })
      ready = response.ok
    } catch {}
    if (ready) {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  assert(ready, 'n8n service readiness deadline')
  receipt.readinessMs = Math.round(performance.now() - startedAt)
  console.log(JSON.stringify({ stage: 'ready', readinessMs: receipt.readinessMs }))
  for (const waitMs of [0, 15_000, 15_000]) {
    await new Promise((resolve) => setTimeout(resolve, waitMs))
    await metrics.sample('engine-idle')
    ownedPids = metrics.ownedPids()
  }
  receipt.status = 'passed'
} catch (error) {
  receipt.status = 'failed'
  receipt.error = error instanceof Error ? error.message : String(error)
  process.exitCode = 1
} finally {
  child.kill('SIGTERM')
  const result = await Promise.race([
    exited.then(() => true),
    new Promise((resolve) => setTimeout(() => resolve(false), 10_000))
  ])
  if (!result) {
    await forceTerminateProcessTree(child)
  }
  receipt.rootExited = child.exitCode !== null || child.signalCode !== null
  const remaining = ownedPids.length
    ? await runProcess({
        program: 'ps',
        args: ['-p', ownedPids.join(','), '-o', 'pid=']
      })
    : { code: 0, stdout: '', stderr: '' }
  receipt.ownedProcessesExited =
    [0, 1].includes(remaining.code) &&
    remaining.stderr.trim() === '' &&
    remaining.stdout.trim() === ''
  if (!receipt.rootExited || !receipt.ownedProcessesExited) {
    receipt.status = 'failed'
    receipt.error ??= 'n8n_owned_process_cleanup_unverified'
    process.exitCode = 1
  }
  writeFileSync(join(directory, 'runtime-private.log'), Buffer.concat(output), { mode: 0o600 })
  writeFileSync(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2))
  console.log(
    JSON.stringify({
      stage: receipt.status,
      directory,
      readinessMs: receipt.readinessMs,
      samples: receipt.samples,
      rootExited: receipt.rootExited
    })
  )
}

async function freePort() {
  const listener = createServer()
  await new Promise((resolve, reject) => {
    listener.once('error', reject)
    listener.listen(0, '127.0.0.1', resolve)
  })
  const address = listener.address()
  assert(address && typeof address === 'object')
  await new Promise((resolve) => listener.close(resolve))
  return address.port
}
