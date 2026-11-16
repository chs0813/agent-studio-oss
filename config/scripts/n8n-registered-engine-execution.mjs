import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { N8nWorkflowCreateSchema } from '../../src/shared/workflow-n8n-engine-types.ts'
import { createIsolatedN8nApiKey } from './n8n-public-api-test-owner.mjs'
import { startN8nOutputReadFaultProxy } from './n8n-output-read-fault-proxy.mjs'

export async function executeRegisteredPublicWorkflow({
  runtime,
  page,
  workflow,
  directory,
  node,
  cli
}) {
  let key
  let proxy
  try {
    await runtime.start()
    key = await createIsolatedN8nApiKey(runtime.baseUrl)
    const connected = await page.evaluate((input) => window.api.n8nEngine.connect(input), {
      baseUrl: runtime.baseUrl,
      apiKey: key.apiKey
    })
    assert.equal(connected.hasCredential, true)
    const stored = JSON.parse(readFileSync(join(directory, 'user-data/orca-data.json'), 'utf8'))
    assert(!JSON.stringify(stored).includes(key.apiKey), 'Settings must not contain the API key')
    proxy = await startN8nOutputReadFaultProxy(
      workflow.nodes
        .find((row) => row.name === 'Submit native task')
        .parameters.url.replace('/tasks', '')
    )
    for (const step of workflow.nodes) {
      if (step.type === 'n8n-nodes-base.httpRequest') {
        step.parameters.url = `${proxy.url}${new URL(step.parameters.url).pathname}`
      }
    }
    workflow.nodes.find((row) => row.name === 'Native task identity').notes =
      `Controlled Studio source rehearsal: ${JSON.stringify(workflow.meta.studioSource)}`
    const payload = N8nWorkflowCreateSchema.parse({
      name: workflow.name,
      nodes: workflow.nodes,
      connections: workflow.connections,
      settings: workflow.settings
    })
    const created = await page.evaluate(
      (input) => window.api.n8nEngine.createWorkflow(input),
      payload
    )
    assert.equal(created.active, false)
    const workflows = await page.evaluate(() => window.api.n8nEngine.listWorkflows({ limit: 10 }))
    assert(workflows.data.some((row) => row.id === created.id))
    writeFileSync(
      join(directory, 'public-api-workflow.json'),
      JSON.stringify({ ...workflow, id: created.id }, null, 2)
    )
    await runtime.stop()
    const executed = await runProcess({
      program: node,
      args: [cli, 'execute', `--id=${created.id}`, '--rawOutput'],
      env: runtime.env,
      timeoutMs: 180000,
      terminationBarrier: true
    })
    writeFileSync(join(directory, 'n8n-execute.log'), executed.stdout + executed.stderr, {
      mode: 0o600
    })
    assert.equal(executed.code, 1, 'The controlled first output read must fail')
    const original = runtime.read()
    assert.equal(original.status, 'error')
    assert.equal(proxy.failures(), 1)
    writeFileSync(
      join(directory, 'native-initial-observation.json'),
      readFileSync(join(directory, 'native-observation.json')),
      { mode: 0o600 }
    )
    await runtime.start()
    const prior = await page.evaluate((id) => window.api.n8nEngine.getExecution(id), original.id)
    assert.equal(prior.status, 'error')
    const retried = await page.evaluate(
      (id) => window.api.n8nEngine.retryExecution(id, false),
      original.id
    )
    assert.notEqual(retried.id, original.id)
    assert.equal(retried.retryOf, original.id)
    assert.equal(retried.status, 'waiting')
    const businessApproval = await runtime.resumeAfterRestart('approved')
    await runtime.startIfStopped()
    const final = await page.evaluate((id) => window.api.n8nEngine.getExecution(id), retried.id)
    assert.equal(final.status, 'success')
    const result = runtime.read(retried.id)
    assert.equal(result.status, 'success')
    assert.equal(
      result.data.resultData.runData['Native task identity'][0].data.main[0][0].json.executionId,
      original.id
    )
    assert.equal(runtime.read(original.id).status, 'error')
    const engineProof = {
      originalExecutionId: original.id,
      retryExecutionId: retried.id,
      retryOf: retried.retryOf,
      originalFailurePreserved: true,
      publicWorkflowId: created.id,
      controlledOutputReadFailureCount: proxy.failures(),
      stableNativeIdentity: true,
      signedApproval: businessApproval
    }
    return { run: result, businessApproval, engineProof }
  } finally {
    if (key) {
      await runtime.startIfStopped()
      await page.evaluate(() => window.api.n8nEngine.disconnect())
      await key.revoke()
    }
    await runtime.stop()
    await proxy?.close()
  }
}
