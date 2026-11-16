import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
const load = () => import('../../config/scripts/easel-n8n-consumer.mjs')
const input = {
  connectionId: '0b32a03e-d003-4a71-8a06-9255b6b21a3e',
  engineConnectionId: 'n8n-tag:scope1',
  definition: {
    schemaVersion: 2,
    workflowId: 'easel-image',
    nodes: [{ id: 'image', type: 'agent_task' }]
  },
  workflowRunId: 'easel-image-run',
  correlationId: 'easel-image-correlation'
}
function fixture() {
  const calls = []
  let launch = {
    connectionId: input.connectionId,
    engineConnectionId: input.engineConnectionId,
    workflowRunId: input.workflowRunId,
    engineWorkflow: { workflowId: 'actual-workflow', versionId: 'v3' },
    executionId: 'execution1'
  }
  let controls = {
    execution: { id: 'execution1', workflowId: 'actual-workflow', status: 'success' },
    nativeTask: { state: 'known', id: 'native1', managedAgentId: 'existing', status: 'completed' },
    nativeTasks: [],
    businessApproval: false,
    cancellationPending: false
  }
  let outputs = {
    execution: controls.execution,
    outputs: [
      {
        sourceNodeName: 'native/image',
        receipt: {
          executionId: 'execution1',
          nodeId: 'image',
          queueItemId: 'native1',
          nativeTurnId: 'turn1',
          artifactRefs: [{ artifactId: 'a1', sha256: `sha256:${'a'.repeat(64)}` }]
        }
      }
    ]
  }
  const api = {
    runs: {
      start: async (r) => {
        calls.push(['start', r])
        return launch
      },
      get: async (r) => {
        calls.push(['get', r])
        return launch
      }
    },
    executions: {
      getControls: async (r) => {
        calls.push(['controls', r])
        return controls
      },
      getOutputs: async (r) => {
        calls.push(['outputs', r])
        return outputs
      },
      cancel: async (r) => {
        calls.push(['cancel', r])
        return controls
      }
    }
  }
  return {
    api,
    calls,
    setLaunch: (r) => {
      launch = r
    },
    setControls: (r) => {
      controls = r
    },
    setOutputs: (r) => {
      outputs = r
    },
    controls,
    outputs
  }
}
test('uses exact source hash and saved scoped outputs without a legacy write', async () => {
  const { createEaselN8nConsumer } = await load()
  const f = fixture()
  const c = createEaselN8nConsumer(f.api, input)
  const started = await c.start()
  assert.equal(started.launch.executionId, 'execution1')
  const r = await c.read()
  assert.equal(r.state, 'succeeded')
  assert.deepEqual(r.artifactRefs, f.outputs.outputs[0].receipt.artifactRefs)
  const request = f.calls.find((x) => x[0] === 'start')[1]
  const text = JSON.stringify(input.definition)
  assert.equal(request.text, text)
  assert.equal(request.sourceHash, `sha256:${createHash('sha256').update(text).digest('hex')}`)
  assert.equal(request.definition, undefined)
  for (const [name, request] of f.calls.filter((x) => ['outputs', 'controls'].includes(x[0]))) {
    assert.deepEqual(request, { connectionId: input.connectionId, executionId: 'execution1' }, name)
  }
  await c.start()
  assert.equal(f.calls.filter((x) => x[0] === 'start').length, 1)
})
test('missing scoped host capability refuses selected n8n and never calls old API', async () => {
  const { createEaselN8nConsumer } = await load()
  let old = 0
  for (const api of [
    undefined,
    {},
    { runs: {} },
    {
      runs: { start: async () => {}, get: async () => {} },
      executions: { getControls: async () => {} }
    }
  ]) {
    assert.throws(() => createEaselN8nConsumer(api, input), /scoped_n8n_consumer_unavailable/)
  }
  assert.throws(() => createEaselN8nConsumer({ workflow: { runV2: () => old++ } }, input))
  assert.equal(old, 0)
})
test('lost launch response is recovered by get only, without retrying start', async () => {
  const { createEaselN8nConsumer } = await load()
  const f = fixture()
  f.api.runs.start = async (r) => {
    f.calls.push(['start', r])
    throw new Error('n8n_automation_delivery_unverifiable')
  }
  const c = createEaselN8nConsumer(f.api, input)
  assert.equal((await c.start()).deliveryUnverifiable, true)
  assert.equal((await c.read()).state, 'succeeded')
  await c.start()
  assert.equal(f.calls.filter((x) => x[0] === 'start').length, 1)
})
test('pre-admission failure is not silently replaced or retriggered', async () => {
  const { createEaselN8nConsumer } = await load()
  const f = fixture()
  f.api.runs.start = async () => {
    throw new Error('source_hash_changed')
  }
  const c = createEaselN8nConsumer(f.api, input)
  await assert.rejects(c.start(), /source_hash_changed/)
  await assert.rejects(c.start(), /source_hash_changed/)
  assert.equal(f.calls.length, 0)
})
for (const message of [
  "Error invoking remote method 'source:run': Error: n8n_automation_delivery_unverifiable",
  "page.evaluate: Error: Error invoking remote method 'source:run': Error: n8n_automation_delivery_unverifiable"
]) {
  test(`transport-decorated delivery loss recovers without resend: ${message}`, async () => {
    const { createEaselN8nConsumer } = await load()
    const f = fixture()
    f.api.runs.start = async (request) => {
      f.calls.push(['start', request])
      throw new Error(message)
    }
    const c = createEaselN8nConsumer(f.api, input)
    assert.equal((await c.start()).deliveryUnverifiable, true)
    assert.equal((await c.read()).state, 'succeeded')
    await c.start()
    assert.equal(f.calls.filter(([name]) => name === 'start').length, 1)
    assert.equal(f.calls.filter(([name]) => name === 'get').length, 1)
    assert.equal(f.calls.filter(([name]) => name === 'cancel').length, 0)
  })
}
test('delivery-loss lookalikes remain errors and do not trigger reconciliation', async () => {
  const { createEaselN8nConsumer } = await load()
  for (const message of [
    'n8n_automation_delivery_unverifiable_extra',
    'ordinary prose n8n_automation_delivery_unverifiable'
  ]) {
    const f = fixture()
    const error = new Error(message)
    f.api.runs.start = async (request) => {
      f.calls.push(['start', request])
      throw error
    }
    const c = createEaselN8nConsumer(f.api, input)
    await assert.rejects(c.start(), (received) => received === error)
    await assert.rejects(c.start(), (received) => received === error)
    assert.deepEqual(
      f.calls.map(([name]) => name),
      ['start']
    )
  }
})
test('absence and an accepted launch without execution remain pending', async () => {
  const { createEaselN8nConsumer } = await load()
  const f = fixture()
  const c = createEaselN8nConsumer(f.api, input)
  f.setLaunch(null)
  assert.equal((await c.read()).state, 'pending')
  f.setLaunch({ ...input, executionId: undefined })
  assert.equal((await c.read()).state, 'pending')
  assert.equal(f.calls.filter((x) => x[0] === 'outputs').length, 0)
})
test('flow success cannot hide live or unverifiable native task controls', async () => {
  const { createEaselN8nConsumer } = await load()
  const f = fixture()
  const c = createEaselN8nConsumer(f.api, input)
  for (const task of [{ state: 'unverifiable' }, { state: 'known', status: 'unknown' }]) {
    f.setControls({ ...f.controls, nativeTask: task })
    assert.equal((await c.read()).state, 'unverifiable')
    assert.equal(await c.cancel(), null)
  }
  f.setControls({
    ...f.controls,
    nativeTasks: [{ nodeId: 'image', task: { state: 'known', status: 'working' } }]
  })
  assert.equal((await c.read()).state, 'pending')
  assert.equal(f.calls.filter((x) => x[0] === 'outputs').length, 0)
  f.setControls({ ...f.controls, nativeTask: { state: 'known', status: 'failed' } })
  assert.equal((await c.read()).state, 'failed')
})
test('saved output receipts must belong to the actual execution and source node', async () => {
  const { createEaselN8nConsumer } = await load()
  const f = fixture()
  const c = createEaselN8nConsumer(f.api, input)
  for (const value of [
    { ...f.outputs, execution: { ...f.outputs.execution, id: 'other' } },
    {
      ...f.outputs,
      outputs: [{ receipt: { ...f.outputs.outputs[0].receipt, executionId: 'other' } }]
    },
    { ...f.outputs, outputs: [{ receipt: { ...f.outputs.outputs[0].receipt, nodeId: 'other' } }] }
  ]) {
    f.setOutputs(value)
    await assert.rejects(c.read(), /saved_n8n_output_scope_mismatch/)
  }
  f.setOutputs({ ...f.outputs, outputs: [] })
  await assert.rejects(c.read(), /saved_n8n_output_missing/)
})
test('cancellation uses the scoped owner and respects pending/unknown controls', async () => {
  const { createEaselN8nConsumer } = await load()
  const f = fixture()
  const c = createEaselN8nConsumer(f.api, input)
  f.setControls({
    ...f.controls,
    execution: { ...f.controls.execution, status: 'running' },
    nativeTask: { state: 'known', status: 'working' }
  })
  await c.cancel()
  assert.deepEqual(f.calls.find((x) => x[0] === 'cancel')[1], {
    connectionId: input.connectionId,
    executionId: 'execution1'
  })
  f.setControls({ ...f.controls, cancellationPending: true })
  await c.cancel()
  f.setControls(f.controls)
  await c.cancel()
  assert.equal(f.calls.filter((x) => x[0] === 'cancel').length, 1)
})

test('page entry refuses unsupported host before any legacy or native dispatch', async () => {
  const { assertEaselN8nPageApi } = await import('../../config/scripts/easel-n8n-page-consumer.mjs')
  let old = 0
  globalThis.window = { api: { workflow: { runV2: () => old++ } } }
  try {
    await assert.rejects(
      assertEaselN8nPageApi({ evaluate: async (fn) => fn() }),
      /scoped_n8n_consumer_unavailable/
    )
    assert.equal(old, 0)
  } finally {
    delete globalThis.window
  }
})
test('page entry resumes saved launch when preview is not ready, without new admission', async () => {
  const { createEaselN8nPageConsumer } =
    await import('../../config/scripts/easel-n8n-page-consumer.mjs')
  const f = fixture()
  let previews = 0
  let statusReads = 0
  const definition = { ...input.definition, workflowId: 'easel-image' }
  const original = process.env.ORCA_EASEL_N8N_CONNECTION_ID
  delete process.env.ORCA_EASEL_N8N_CONNECTION_ID
  globalThis.window = {
    api: {
      n8nEngine: {
        ...f.api,
        getStatus: async () => {
          statusReads++
          return { settings: { connectionId: input.connectionId } }
        },
        studioImports: {
          preview: async () => {
            previews++
            return { ready: false }
          }
        }
      }
    }
  }
  try {
    const p = await createEaselN8nPageConsumer({ evaluate: async (fn, arg) => fn(arg) }, definition)
    assert.equal(p.recoveredExistingLaunch, true)
    assert.equal((await p.consumer.read()).state, 'succeeded')
    assert.equal(previews, 0)
    assert.equal(statusReads, 1)
    assert.equal(f.calls.filter((x) => x[0] === 'start').length, 1)
  } finally {
    delete globalThis.window
    if (original !== undefined) {
      process.env.ORCA_EASEL_N8N_CONNECTION_ID = original
    }
  }
})
test('page entry uses actual preview namespace/hash and leaves readiness to the owner', async () => {
  const { createEaselN8nPageConsumer } =
    await import('../../config/scripts/easel-n8n-page-consumer.mjs')
  const f = fixture()
  f.setLaunch(null)
  let previews = 0
  const definition = { ...input.definition, workflowId: 'easel-image' }
  const original = process.env.ORCA_EASEL_N8N_CONNECTION_ID
  process.env.ORCA_EASEL_N8N_CONNECTION_ID = input.connectionId
  globalThis.window = {
    api: {
      n8nEngine: {
        ...f.api,
        studioImports: {
          preview: async ({ text }) => {
            previews++
            return {
              ready: false,
              engineConnectionId: input.engineConnectionId,
              sourceHash: `sha256:${createHash('sha256').update(text).digest('hex')}`
            }
          }
        }
      }
    }
  }
  try {
    const p = await createEaselN8nPageConsumer({ evaluate: async (fn, arg) => fn(arg) }, definition)
    assert.equal(p.recoveredExistingLaunch, false)
    assert.equal(previews, 1)
    assert.equal(f.calls.filter((x) => x[0] === 'start').length, 1)
    assert.equal(
      f.calls.find((x) => x[0] === 'start')[1].engineConnectionId,
      input.engineConnectionId
    )
  } finally {
    delete globalThis.window
    if (original !== undefined) {
      process.env.ORCA_EASEL_N8N_CONNECTION_ID = original
    } else {
      delete process.env.ORCA_EASEL_N8N_CONNECTION_ID
    }
  }
})

test('existing run identity cannot certify changed source as newly executed', async () => {
  const { createEaselN8nPageConsumer } =
    await import('../../config/scripts/easel-n8n-page-consumer.mjs')
  const f = fixture()
  let admissions = 0
  f.api.runs.start = async () => {
    admissions++
    throw new Error('n8n_workflow_launch_request_conflict')
  }
  const original = process.env.ORCA_EASEL_N8N_CONNECTION_ID
  process.env.ORCA_EASEL_N8N_CONNECTION_ID = input.connectionId
  globalThis.window = { api: { n8nEngine: f.api } }
  try {
    await assert.rejects(
      createEaselN8nPageConsumer(
        { evaluate: async (fn, arg) => fn(arg) },
        { ...input.definition, title: 'Changed source with same workflow ID' }
      ),
      /n8n_workflow_launch_request_conflict/
    )
    assert.equal(admissions, 1)
  } finally {
    delete globalThis.window
    if (original !== undefined) {
      process.env.ORCA_EASEL_N8N_CONNECTION_ID = original
    } else {
      delete process.env.ORCA_EASEL_N8N_CONNECTION_ID
    }
  }
})

test('wrong launch/control scope is rejected instead of reading another service result', async () => {
  const { createEaselN8nConsumer } = await load()
  const f = fixture()
  const c = createEaselN8nConsumer(f.api, input)
  f.setLaunch({
    connectionId: 'another',
    engineConnectionId: input.engineConnectionId,
    workflowRunId: input.workflowRunId,
    executionId: 'execution1'
  })
  await assert.rejects(c.read(), /saved_n8n_launch_scope_mismatch/)
  f.setLaunch({
    connectionId: input.connectionId,
    engineConnectionId: input.engineConnectionId,
    workflowRunId: input.workflowRunId,
    executionId: 'execution1',
    engineWorkflow: { workflowId: 'actual-workflow' }
  })
  for (const execution of [
    { id: 'other', workflowId: 'actual-workflow', status: 'success' },
    { id: 'execution1', workflowId: 'other', status: 'success' }
  ]) {
    f.setControls({ ...f.controls, execution })
    await assert.rejects(c.read(), /saved_n8n_control_scope_mismatch/)
  }
})
test('waiting approvals, errors and pending cancellation preserve owner state', async () => {
  const { createEaselN8nConsumer } = await load()
  const f = fixture()
  const c = createEaselN8nConsumer(f.api, input)
  f.setControls({
    ...f.controls,
    execution: { ...f.controls.execution, status: 'waiting' },
    businessApproval: true
  })
  assert.equal((await c.read()).state, 'pending')
  f.setControls({ ...f.controls, execution: { ...f.controls.execution, status: 'error' } })
  assert.equal((await c.read()).state, 'failed')
  f.setControls({ ...f.controls, cancellationPending: true })
  assert.equal((await c.read()).state, 'pending')
  assert.equal(f.calls.filter((x) => x[0] === 'outputs').length, 0)
})
