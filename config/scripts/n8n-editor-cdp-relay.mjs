import { WebSocket, WebSocketServer } from 'ws'

/** Playwright ignores Electron's webview target type. Normalize only this isolated editor
 * guest's CDP metadata; commands still reach the original guest and security/session owner. */
export async function createN8nEditorCdpRelay({ upstreamUrl, editorOrigin, editorOrigins = [] }) {
  const server = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await new Promise((resolve, reject) => {
    server.once('listening', resolve)
    server.once('error', reject)
  })
  const connections = new Set()
  const normalize = (target) => {
    if (target?.type !== 'webview') {
      return
    }
    try {
      if ([editorOrigin, ...editorOrigins].includes(new URL(target.url).origin)) {
        target.type = 'page'
      }
    } catch {}
  }
  server.on('connection', (client) => {
    const upstream = new WebSocket(upstreamUrl)
    connections.add(client)
    connections.add(upstream)
    const pending = []
    client.on('message', (data) => {
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.send(data, { binary: false })
      } else {
        pending.push(data)
      }
    })
    upstream.on('open', () => {
      for (const data of pending.splice(0)) {
        upstream.send(data, { binary: false })
      }
    })
    upstream.on('message', (data) => {
      const message = JSON.parse(data.toString())
      normalize(message.params?.targetInfo)
      for (const target of message.result?.targetInfos ?? []) {
        normalize(target)
      }
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify(message))
      }
    })
    const close = () => {
      client.terminate()
      upstream.terminate()
      connections.delete(client)
      connections.delete(upstream)
    }
    client.on('close', close)
    upstream.on('close', close)
    client.on('error', close)
    upstream.on('error', close)
  })
  return {
    endpoint: `ws://127.0.0.1:${server.address().port}`,
    close: async () => {
      for (const connection of connections) {
        connection.terminate()
      }
      await new Promise((resolve) => server.close(resolve))
    }
  }
}
