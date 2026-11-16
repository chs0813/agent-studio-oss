import assert from 'node:assert/strict'
import { createServer } from 'node:http'

/** One controlled read transport failure; every native send/status remains the real source host. */
export async function startN8nOutputReadFaultProxy(target) {
  assert.equal(new URL(target).hostname, '127.0.0.1')
  let failures = 0
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname
    if (path === '/tasks/output' && failures === 0) {
      failures += 1
      response.writeHead(503, { 'content-type': 'application/json' })
      response.end('{"error":"controlled_output_read_transport_failure"}')
      return
    }
    const chunks = []
    for await (const chunk of request) {
      chunks.push(chunk)
    }
    try {
      const actual = await fetch(`${target}${path}`, {
        method: request.method,
        headers: {
          authorization: request.headers.authorization,
          'content-type': 'application/json'
        },
        body: Buffer.concat(chunks)
      })
      response.writeHead(actual.status, { 'content-type': 'application/json' })
      response.end(await actual.text())
    } catch {
      response.writeHead(503)
      response.end('source_host_unreachable')
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  assert(address && typeof address !== 'string')
  return {
    url: `http://127.0.0.1:${address.port}`,
    failures: () => failures,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(resolve)
      })
  }
}
