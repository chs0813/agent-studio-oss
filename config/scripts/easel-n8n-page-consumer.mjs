import { createHash } from 'node:crypto'
import { createEaselN8nConsumer } from './easel-n8n-consumer.mjs'

export async function assertEaselN8nPageApi(page) {
  const supported = await page.evaluate(() => {
    const api = window.api?.n8nEngine
    return (
      ['start', 'get'].every((name) => typeof api?.runs?.[name] === 'function') &&
      ['getControls', 'getOutputs', 'cancel'].every(
        (name) => typeof api?.executions?.[name] === 'function'
      )
    )
  })
  if (!supported) {
    throw new Error('scoped_n8n_consumer_unavailable')
  }
}

export async function createEaselN8nPageConsumer(page, definition) {
  await assertEaselN8nPageApi(page)
  const connectionId =
    process.env.ORCA_EASEL_N8N_CONNECTION_ID ??
    (await page.evaluate(() => window.api.n8nEngine.getStatus())).settings?.connectionId
  if (!connectionId) {
    throw new Error('easel_n8n_connection_required')
  }
  const workflowRunId = `${definition.workflowId}-run`
  const existing = await page.evaluate((scope) => window.api.n8nEngine.runs.get(scope), {
    connectionId,
    workflowRunId
  })
  let engineConnectionId = existing?.engineConnectionId
  if (!engineConnectionId) {
    const text = JSON.stringify(definition)
    const preview = await page.evaluate(
      (request) => window.api.n8nEngine.studioImports.preview(request),
      { connectionId, text }
    )
    if (preview.sourceHash !== `sha256:${createHash('sha256').update(text).digest('hex')}`) {
      throw new Error('easel_n8n_preview_source_mismatch')
    }
    engineConnectionId = preview.engineConnectionId
    // Readiness is owned by admission. In particular it cannot block an existing run read.
  }
  const consumer = createEaselN8nConsumer(
    {
      runs: {
        start: (request) =>
          page.evaluate((value) => window.api.n8nEngine.runs.start(value), request),
        get: (request) => page.evaluate((value) => window.api.n8nEngine.runs.get(value), request)
      },
      executions: {
        getControls: (request) =>
          page.evaluate((value) => window.api.n8nEngine.executions.getControls(value), request),
        getOutputs: (request) =>
          page.evaluate((value) => window.api.n8nEngine.executions.getOutputs(value), request),
        cancel: (request) =>
          page.evaluate((value) => window.api.n8nEngine.executions.cancel(value), request)
      }
    },
    {
      connectionId,
      engineConnectionId,
      definition,
      workflowRunId,
      correlationId: `${definition.workflowId}-correlation`
    }
  )
  // The existing owner checks frozen source/correlation before its read-only recovery branch.
  // Skipping this call would misattribute an old success to a changed current definition.
  await consumer.start()
  return { consumer, workflowRunId, recoveredExistingLaunch: Boolean(existing) }
}
