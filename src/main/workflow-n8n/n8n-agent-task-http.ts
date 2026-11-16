import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage } from 'node:http'
import { ZodError } from 'zod'
import { N8nAutomationAdmissionRefusal } from './n8n-automation-admission-refusal'
import type { N8nNativeAgentTasks } from './n8n-native-agent-task'
import type { N8nNativeTaskOutput } from './n8n-native-task-output'
import type { N8nNativeTaskControls } from './n8n-native-task-controls'

const MAX_BODY_BYTES = 1024 * 1024

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    length += bytes.length
    if (length > MAX_BODY_BYTES) {
      throw new Error('n8n_agent_task_body_too_large')
    }
    chunks.push(bytes)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

/** Explicitly started by its host; does not register a second execution owner. */
export async function startN8nAgentTaskHttp(
  tasks: N8nNativeAgentTasks,
  outputs?: N8nNativeTaskOutput,
  controls?: N8nNativeTaskControls,
  options: { token?: string; port?: number } = {}
) {
  const token = options.token ?? randomBytes(32).toString('hex')
  const port = options.port ?? 0
  if (!/^[a-f0-9]{64}$/.test(token) || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('n8n_agent_task_listener_config_invalid')
  }
  const authorization = Buffer.from(`Bearer ${token}`)
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json')
    response.setHeader('Cache-Control', 'no-store')
    const supplied = Buffer.from(request.headers.authorization ?? '')
    if (supplied.length !== authorization.length || !timingSafeEqual(supplied, authorization)) {
      response.writeHead(401).end(JSON.stringify({ error: 'n8n_agent_task_unauthorized' }))
      return
    }
    const routes = [
      '/tasks',
      '/tasks/status',
      '/tasks/poll',
      ...(outputs ? ['/tasks/output', '/tasks/easel-output'] : []),
      ...(controls ? ['/tasks/cancel', '/tasks/retry'] : [])
    ]
    if (request.method !== 'POST' || !routes.includes(request.url ?? '')) {
      response.writeHead(404).end(JSON.stringify({ error: 'n8n_agent_task_route_not_found' }))
      return
    }
    if (!request.headers['content-type']?.startsWith('application/json')) {
      response.writeHead(415).end(JSON.stringify({ error: 'n8n_agent_task_json_required' }))
      return
    }
    try {
      const input = await readBody(request)
      if (controls && (request.url === '/tasks/cancel' || request.url === '/tasks/retry')) {
        const item =
          request.url === '/tasks/cancel'
            ? await controls.cancel(input)
            : await controls.retry(input)
        response.writeHead(200).end(JSON.stringify({ item }))
        return
      }
      if ((request.url === '/tasks/output' || request.url === '/tasks/easel-output') && outputs) {
        const output =
          request.url === '/tasks/easel-output'
            ? await outputs.materializeEaselAttempt(input)
            : await outputs.materialize(input)
        response.writeHead(200).end(JSON.stringify({ output }))
        return
      }
      const item = request.url === '/tasks' ? await tasks.submit(input) : await tasks.status(input)
      // n8n retries the failed HTTP node with cached input; always read its original task again.
      if (
        request.url === '/tasks/poll' &&
        item &&
        ['failed', 'cancelled', 'interrupted'].includes(item.status)
      ) {
        response.writeHead(409).end(JSON.stringify({ error: `native_task_${item.status}` }))
        return
      }
      response.writeHead(item ? 200 : 404).end(JSON.stringify({ item }))
    } catch (error) {
      const code = error instanceof Error ? error.message : 'n8n_agent_task_failed'
      const invalid = error instanceof ZodError || error instanceof SyntaxError
      const tooLarge = code === 'n8n_agent_task_body_too_large'
      const conflict =
        code.includes('request_conflict') ||
        code.includes('admission_conflict') ||
        code.includes('idempotency_conflict') ||
        code.includes('transition_conflict')
      response
        .writeHead(
          invalid
            ? 400
            : tooLarge
              ? 413
              : conflict
                ? 409
                : code === 'n8n_agent_task_not_found'
                  ? 404
                  : 503
        )
        .end(
          JSON.stringify({
            error: invalid ? 'n8n_agent_task_invalid_request' : code,
            ...(error instanceof N8nAutomationAdmissionRefusal
              ? { admission: error.admission }
              : {})
          })
        )
    }
  })
  server.requestTimeout = 30_000
  server.headersTimeout = 10_000
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve()
    })
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('n8n_agent_task_listener_unavailable')
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    isListening: () => server.listening,
    token,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
        server.closeIdleConnections()
      })
  }
}
