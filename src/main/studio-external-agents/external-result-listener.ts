import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http'
import { ExternalParametersSchema } from './external-agent-contract'
import { z } from 'zod'
import type { StudioAutomationEvent } from '../../shared/studio-automation'
import type { ExternalResultIngest } from './external-result-ingest'
import {
  isTailnetAddress,
  tailscaleAddress,
  tailscaleNode,
  runTailscale,
  type TailscaleCommand
} from './external-tailnet'

const webhookEnvelope = z
  .object({
    eventId: z.string().trim().min(1).max(240),
    occurredAt: z.number().int().nonnegative()
  })
  .strict()
export type AutomationWebhookIngress = {
  authorize: (token: string) => boolean | Promise<boolean>
  deliver: (event: StudioAutomationEvent) => Promise<readonly unknown[]>
}

function readBody(request: IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let total = 0
    let exceeded = false
    request.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total > maxBytes) {
        exceeded = true
        chunks.length = 0
        resolve(null)
      } else if (!exceeded) {
        chunks.push(chunk)
      }
    })
    request.on('end', () => resolve(exceeded ? null : Buffer.concat(chunks)))
    request.on('error', () => resolve(null))
    request.on('aborted', () => resolve(null))
  })
}

export function externalRequestHandler(deps: {
  ingest: Pick<ExternalResultIngest, 'authorize' | 'result'>
  allowedNode: () => string
  parameters: () => unknown
  command: TailscaleCommand
  automationWebhook?: AutomationWebhookIngress
}): (request: IncomingMessage, response: ServerResponse) => void {
  return (request, response) => {
    const finish = (code: number, body: unknown = {}) => {
      if (response.writableEnded) {
        return
      }
      response.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      response.end(JSON.stringify(body))
    }
    const handle = async () => {
      const match = /^\/v1\/external\/tasks\/([0-9a-f-]{36})(\/result)?$/.exec(request.url ?? '')
      const webhook =
        deps.automationWebhook && request.method === 'POST'
          ? /^\/v1\/automations\/hooks\/([A-Za-z0-9_-]{1,240})$/.exec(request.url ?? '')
          : null
      if (
        !webhook &&
        (!match ||
          !((request.method === 'POST' && match[2]) || (request.method === 'GET' && !match[2])))
      ) {
        return finish(404)
      }
      const ip = request.socket.remoteAddress ?? ''
      const allowed = deps.allowedNode().trim()
      const localWebhook = webhook && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)
      if (
        !localWebhook &&
        (!isTailnetAddress(ip) || !allowed || (await tailscaleNode(ip, deps.command)) !== allowed)
      ) {
        return finish(403)
      }
      const token =
        /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.authorization ?? '')?.[1] ?? ''
      if (webhook && deps.automationWebhook) {
        const key = webhook[1]
        if (!key) {
          return finish(400)
        }
        if (!token || !(await deps.automationWebhook.authorize(token))) {
          return finish(401)
        }
        if (
          request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !==
          'application/json'
        ) {
          return finish(415)
        }
        const body = await readBody(
          request,
          ExternalParametersSchema.parse(deps.parameters()).externalResultMaxBytes
        )
        if (!body) {
          return finish(413)
        }
        let envelope: z.infer<typeof webhookEnvelope>
        try {
          envelope = webhookEnvelope.parse(JSON.parse(body.toString('utf8')))
        } catch {
          return finish(400)
        }
        const accepted = await deps.automationWebhook.deliver({ ...envelope, type: 'webhook', key })
        return finish(202, { accepted: accepted.length })
      }
      const id = match?.[1]
      if (!id) {
        return finish(404)
      }
      const auth = deps.ingest.authorize(id, token)
      if (!auth.task) {
        return finish(auth.code)
      }
      if (request.method === 'GET') {
        return finish(200, {
          request_id: id,
          task: auth.task.task,
          deadline: auth.task.deadlineAt,
          format: {
            status: 'completed|failed|needs_input',
            summary: '',
            content: '',
            artifacts: []
          }
        })
      }
      if (
        request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json'
      ) {
        return finish(415)
      }
      const maxBytes = ExternalParametersSchema.parse(deps.parameters()).externalResultMaxBytes
      if (Number(request.headers['content-length']) > maxBytes) {
        return finish(413)
      }
      const body = await readBody(request, maxBytes)
      return finish(body ? deps.ingest.result(id, token, body) : 413)
    }
    void handle().catch(() => finish(500))
  }
}

/** Never falls back to a wildcard or loopback address. */
export async function startExternalResultListener(deps: {
  ingest: ExternalResultIngest
  allowedNode: () => string
  parameters: () => unknown
  command?: TailscaleCommand
  listen?: (server: Server, port: number, host: string) => Promise<void>
  automationWebhook?: AutomationWebhookIngress
}): Promise<{ server: Server; address: string; port: number } | null> {
  const command = deps.command ?? runTailscale
  const address = await tailscaleAddress(command)
  if (!address || !deps.allowedNode().trim()) {
    return null
  }
  const server = createServer(externalRequestHandler({ ...deps, command }))
  server.requestTimeout = 15_000
  server.headersTimeout = 10_000
  const port = ExternalParametersSchema.parse(deps.parameters()).externalListenerPort
  try {
    await (
      deps.listen ??
      ((target, listenPort, host) =>
        new Promise<void>((resolve, reject) => {
          target.once('error', reject)
          target.listen(listenPort, host, () => {
            target.off('error', reject)
            resolve()
          })
        }))
    )(server, port, address)
    return { server, address, port }
  } catch {
    server.close()
    return null
  }
}
