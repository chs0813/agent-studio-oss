import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { spawnProcess } from '../../src/shared/child-process/run-process.ts'
import { forceTerminateProcessTree } from '../../src/shared/child-process/process-tree-termination.ts'
import {
  n8nBusinessApprovalAddress,
  n8nBusinessApprovalReference
} from '../../src/main/workflow-n8n/n8n-business-approval-address.ts'

/** Observes only a disposable test database; never becomes the production n8n client. */
export async function prepareApprovalRuntime(userDirectory) {
  // Preserve startup diagnostics even if n8n exits before initializing its data folder.
  mkdirSync(userDirectory, { recursive: true, mode: 0o700 })
  const port = await freePort()
  const brokerPort = await freePort()
  const cli = process.env.N8N_CLI_PATH
  const node = process.env.N8N_NODE_PATH
  assert(cli && node)
  const { parse } = createRequire(cli)('flatted')
  const { Expression } = createRequire(cli)('n8n-workflow')
  const env = {
    PATH: process.env.PATH,
    HOME: userDirectory,
    N8N_USER_FOLDER: userDirectory,
    N8N_HOST: '127.0.0.1',
    N8N_LISTEN_ADDRESS: '127.0.0.1',
    N8N_PORT: String(port),
    WEBHOOK_URL: `http://127.0.0.1:${port}/`,
    N8N_SECURE_COOKIE: 'false',
    N8N_RUNNERS_BROKER_PORT: String(brokerPort),
    N8N_RUNNERS_BROKER_LISTEN_ADDRESS: '127.0.0.1',
    N8N_DIAGNOSTICS_ENABLED: 'false',
    N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
    N8N_TEMPLATES_ENABLED: 'false',
    N8N_PERSONALIZATION_ENABLED: 'false',
    N8N_ENFORCE_SETTINGS_FILE_PERMISSIONS: 'true',
    N8N_LOG_LEVEL: 'warn'
  }
  let active
  const read = (executionId) => {
    const database = new DatabaseSync(join(userDirectory, '.n8n', 'database.sqlite'), {
      readOnly: true
    })
    try {
      const query =
        'SELECT e.id, e.status, d.data FROM execution_entity e JOIN execution_data d ON d.executionId=e.id'
      const row =
        executionId === undefined
          ? database.prepare(`${query} ORDER BY e.id DESC LIMIT 1`).get()
          : database.prepare(`${query} WHERE e.id = ?`).get(executionId)
      assert(row, 'Persisted n8n execution required')
      return { id: String(row.id), status: row.status, data: parse(row.data) }
    } finally {
      database.close()
    }
  }
  const start = async () => {
    assert(!active, 'Test service already started')
    const child = spawnProcess({ program: node, args: [cli, 'start'], env, detached: true })
    const chunks = []
    let bytes = 0
    const capture = (chunk) => {
      bytes += chunk.length
      if (bytes <= 1024 * 1024) {
        chunks.push(chunk)
      }
    }
    child.stdout.on('data', capture)
    child.stderr.on('data', capture)
    child.stdout.on('error', () => {})
    child.stderr.on('error', () => {})
    const exit = new Promise((resolve, reject) => {
      child.once('exit', resolve)
      child.once('error', reject)
    })
    active = { child, exit, chunks }
    let readiness = { status: null, error: null }
    try {
      await poll(async () => {
        if (child.exitCode !== null) {
          throw new Error(`n8n_approval_service_exited:${child.exitCode}`)
        }
        try {
          const response = await fetch(`http://127.0.0.1:${port}/healthz/readiness`, {
            signal: AbortSignal.timeout(1000)
          })
          readiness = { status: response.status, error: null }
          return response.ok
        } catch (error) {
          readiness = { status: null, error: String(error).slice(0, 240) }
          return false
        }
      }, 60_000)
    } catch (error) {
      writeFileSync(
        join(userDirectory, 'approval-startup-readiness.json'),
        JSON.stringify({
          url: `http://127.0.0.1:${port}/healthz/readiness`,
          readiness,
          exitCode: child.exitCode,
          signalCode: child.signalCode
        }),
        { mode: 0o600 }
      )
      throw error
    }
  }
  const stop = async () => {
    if (!active) {
      return
    }
    const current = active
    active = undefined
    current.child.kill('SIGTERM')
    const ended = await Promise.race([
      current.exit.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), 10_000))
    ])
    if (!ended) {
      await forceTerminateProcessTree(current.child)
    }
    assert(
      current.child.exitCode !== null || current.child.signalCode !== null,
      'n8n test service exit must be verified'
    )
    writeFileSync(
      join(userDirectory, `approval-server-${current.child.pid}-private.log`),
      Buffer.concat(current.chunks),
      { mode: 0o600 }
    )
  }
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    env,
    read,
    start,
    stop,
    startIfStopped: async () => {
      if (!active) {
        await start()
      }
    },
    validateBodyExpressions(workflow) {
      const expression = new Expression('UTC')
      for (const step of workflow.nodes) {
        const body = step.parameters.jsonBody
        if (typeof body !== 'string' || !body.startsWith('={{')) {
          continue
        }
        const parsed = JSON.parse(
          expression.resolveSimpleParameterValue(
            body.replace(
              `...$('Native task identity').first().json`,
              'executionId: "syntax-check"'
            ),
            {}
          )
        )
        assert.equal(parsed.executionId, 'syntax-check')
      }
    },
    async resumeAfterRestart(decision) {
      assert.equal(read().status, 'waiting')
      try {
        if (!active) {
          await start()
        }
        assert.equal(read().status, 'waiting')
        await stop()
        await start()
        assert.equal(read().status, 'waiting')
        return { ...(await this.resume(decision)), waitingSurvivedServiceRestart: true }
      } finally {
        await stop()
      }
    },
    async resume(decision) {
      const waiting = read()
      assert.equal(waiting.status, 'waiting')
      const name = waiting.data.resultData.lastNodeExecuted
      const step = waiting.data.resultData.runData[name]?.at(-1)
      const link = step?.metadata?.resumeUrl
      assert(link, 'Use the engine-authored signed resume link')
      const database = new DatabaseSync(join(userDirectory, '.n8n', 'database.sqlite'), {
        readOnly: true
      })
      let options
      try {
        const row = database
          .prepare('SELECT workflowData FROM execution_data WHERE executionId = ?')
          .get(waiting.id)
        assert(row, 'Original persisted test workflow required')
        const node = JSON.parse(row.workflowData).nodes.find((entry) => entry.name === name)
        assert(node?.type === 'n8n-nodes-base.wait', 'Original waiting node required')
        options = node.parameters.options
      } finally {
        database.close()
      }
      const address = n8nBusinessApprovalAddress(link, options)
      assert(address, 'Known native business wait address required')
      const approvalRef = n8nBusinessApprovalReference(
        waiting.id,
        name,
        waiting.data.resultData.runData[name].length,
        address
      )
      const url = new URL(address)
      assert.equal(url.origin, `http://127.0.0.1:${port}`)
      assert(url.searchParams.get('signature'), 'Signed n8n resume link required')
      const invalid = new URL(url)
      invalid.searchParams.set('signature', 'invalid')
      const refused = await fetch(invalid, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision, approvalRef })
      })
      assert([401, 403].includes(refused.status), 'Invalid resume signature must be refused')
      assert.equal(read().status, 'waiting')
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision, approvalRef })
      })
      assert(response.ok, `n8n signed resume failed:${response.status}`)
      // Easel retains two downstream stages, each with the durable 65-second interval Wait.
      await poll(async () => read().status !== 'waiting' && read().status !== 'running', 180_000)
      const completed = read()
      assert.equal(completed.id, waiting.id)
      assert.equal(completed.status, decision === 'approved' ? 'success' : 'error')
      const runData = completed.data.resultData.runData
      if (decision === 'approved') {
        assert(runData['Native result'])
      } else {
        assert(!runData['Native result'])
        assert.equal(completed.data.resultData.error?.message, 'business_approval_rejected')
      }
      const replay = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision, approvalRef })
      })
      assert.equal(replay.status, 409, 'Completed approval cannot resume another execution')
      return {
        decision,
        executionId: completed.id,
        executionStatus: completed.status,
        invalidSignatureRefused: true,
        replayRefused: true,
        deliveryReached: decision === 'approved'
      }
    }
  }
}

/** @param {number | null} timeoutMs */
export async function poll(read, timeoutMs) {
  const until = timeoutMs === null ? Infinity : Date.now() + timeoutMs
  while (Date.now() < until) {
    if (await read()) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error('n8n_approval_observation_deadline')
}

async function freePort() {
  const server = createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  assert(address && typeof address === 'object')
  await new Promise((resolve) => server.close(resolve))
  return address.port
}
