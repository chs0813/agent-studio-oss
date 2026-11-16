import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { HermesGatewayAdapter } from './hermes-gateway'
import type { GatewaySocket } from './hermes-gateway-support'

class GatewayChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  killed = false
  kill = vi.fn(() => {
    this.killed = true
    return true
  })
}

class GatewaySocketFixture extends EventEmitter implements GatewaySocket {
  readyState = 0
  methods: string[] = []

  send(raw: string): void {
    const frame = JSON.parse(raw)
    this.methods.push(frame.method)
    const result = frame.method === 'session.resume' ? { session_id: 'runtime-1' } : {}
    queueMicrotask(() => this.emit('message', JSON.stringify({ id: frame.id, result })))
  }

  close(): void {
    this.readyState = 3
    this.emit('close')
  }
}

class ConnectionFixture extends HermesGatewayAdapter {
  ready(): Promise<void> {
    return this.ensureConnected()
  }

  read(): Promise<unknown> {
    return this.request('session.active_list', {})
  }
}

function gatewayFixture(firstSocket?: 'error' | 'close' | 'defer') {
  const children: GatewayChild[] = []
  const sockets: GatewaySocketFixture[] = []
  const spawnProcess = vi.fn(() => {
    const child = new GatewayChild()
    children.push(child)
    queueMicrotask(() =>
      child.stdout.emit('data', `HERMES_BACKEND_READY port=${43123 + children.length}\n`)
    )
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies the child lifecycle, streams and termination seam exercised here.
    return child as never
  })
  const createSocket = vi.fn(() => {
    const socket = new GatewaySocketFixture()
    sockets.push(socket)
    queueMicrotask(() => {
      if (firstSocket === 'error' && sockets.length === 1) {
        socket.emit('error', new Error('connection failed'))
      } else if (firstSocket === 'close' && sockets.length === 1) {
        socket.close()
      } else if (!(firstSocket === 'defer' && sockets.length === 1)) {
        socket.readyState = 1
        socket.emit('open')
      }
    })
    return socket
  })
  const connection = new ConnectionFixture({ spawnProcess, createSocket })
  return { connection, children, sockets, spawnProcess, createSocket }
}

describe('Hermes gateway connection recovery', () => {
  it('coalesces reconnects onto the original live process and authenticated endpoint', async () => {
    const { connection, children, sockets, spawnProcess, createSocket } = gatewayFixture()
    try {
      await connection.ready()
      sockets[0].close()
      await Promise.all([connection.ready(), connection.ready()])
      await expect(connection.read()).resolves.toEqual({})
      expect(spawnProcess).toHaveBeenCalledTimes(1)
      expect(createSocket).toHaveBeenCalledTimes(2)
      expect(createSocket.mock.calls[1]).toEqual(createSocket.mock.calls[0])
      expect(children[0].kill).not.toHaveBeenCalled()
      expect(sockets[1].methods).toContain('client.capabilities')
    } finally {
      await connection.close()
    }
  })

  it('retries a failed socket handshake without spawning another owner', async () => {
    const { connection, children, spawnProcess } = gatewayFixture('error')
    try {
      await expect(connection.ready()).rejects.toThrow('connection failed')
      await connection.ready()
      await expect(connection.read()).resolves.toEqual({})
      expect(spawnProcess).toHaveBeenCalledTimes(1)
      expect(children[0].kill).not.toHaveBeenCalled()
    } finally {
      await connection.close()
    }
  })

  it('rejects a handshake closed before opening, then retries the original endpoint', async () => {
    const { connection, spawnProcess } = gatewayFixture('close')
    try {
      await expect(connection.ready()).rejects.toThrow('Hermes gateway connection closed')
      await connection.ready()
      expect(spawnProcess).toHaveBeenCalledTimes(1)
    } finally {
      await connection.close()
    }
  })

  it('does not treat a sent kill signal as confirmed process exit', async () => {
    const { connection, children, sockets, spawnProcess } = gatewayFixture()
    try {
      await connection.ready()
      children[0].killed = true
      sockets[0].close()
      await connection.ready()
      expect(spawnProcess).toHaveBeenCalledTimes(1)
    } finally {
      await connection.close()
    }
  })

  it('checks the connection before cached resume and a send on a known runtime', async () => {
    const { connection, sockets, spawnProcess } = gatewayFixture()
    const binding = { agent: 'hermes', sessionId: 'stored-1' } as const
    try {
      await connection.resume(binding)
      sockets[0].close()
      await connection.resume(binding)
      expect(sockets).toHaveLength(2)
      expect(
        sockets.flatMap((socket) => socket.methods).filter((m) => m === 'session.resume')
      ).toHaveLength(1)
      sockets[1].close()
      await expect(
        connection.send(binding, 'test', {
          beforeSend: () => {
            throw new Error('authorization changed')
          }
        })
      ).rejects.toThrow('authorization changed')
      expect(sockets).toHaveLength(3)
      expect(spawnProcess).toHaveBeenCalledTimes(1)
      expect(sockets.flatMap((socket) => socket.methods)).not.toContain('prompt.submit')
    } finally {
      await connection.close()
    }
  })

  it('settles an in-flight handshake on explicit close and ignores a late open', async () => {
    const { connection, children, sockets } = gatewayFixture('defer')
    const rejected = expect(connection.ready()).rejects.toThrow('Hermes gateway connection closed')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    await connection.close()
    await rejected
    sockets[0].emit('open')
    expect(sockets[0].methods).toEqual([])
    expect(children[0].kill).toHaveBeenCalledTimes(1)
  })

  it('handles a transport error after opening and ignores stale socket close events', async () => {
    const { connection, sockets, spawnProcess } = gatewayFixture()
    try {
      await connection.ready()
      expect(() => sockets[0].emit('error', new Error('connection lost'))).not.toThrow()
      await connection.ready()
      const read = connection.read()
      sockets[0].emit('close')
      await expect(read).resolves.toEqual({})
      expect(spawnProcess).toHaveBeenCalledTimes(1)
    } finally {
      await connection.close()
    }
  })

  it('does not open a late endpoint after explicit close while waiting for the port', async () => {
    const child = new GatewayChild()
    const createSocket = vi.fn(() => new GatewaySocketFixture())
    const connection = new ConnectionFixture({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture provides the supervised child streams and lifecycle used by port discovery.
      spawnProcess: () => child as never,
      createSocket
    })
    const rejected = expect(connection.ready()).rejects.toThrow('Hermes adapter closed')
    await connection.close()
    child.stdout.emit('data', 'HERMES_BACKEND_READY port=43123\n')
    await rejected
    expect(createSocket).not.toHaveBeenCalled()
  })

  it('keeps an unverified startup owner after a readiness timeout', async () => {
    const child = new GatewayChild()
    const spawnProcess = vi.fn(() => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The fixture supplies the supervised child streams and lifecycle without a ready port.
      return child as never
    })
    const connection = new ConnectionFixture({ spawnProcess, portTimeoutMs: 5 })
    try {
      await expect(connection.ready()).rejects.toThrow('Timed out waiting for Hermes Gateway')
      await expect(connection.ready()).rejects.toThrow('readiness is unverifiable')
      expect(spawnProcess).toHaveBeenCalledTimes(1)
      expect(child.kill).not.toHaveBeenCalled()
    } finally {
      await connection.close()
    }
  })

  it.each(['exitCode', 'signalCode'] as const)(
    'replaces the process only after an observed %s',
    async (field) => {
      const { connection, children, spawnProcess, createSocket } = gatewayFixture()
      try {
        const binding = { agent: 'hermes', sessionId: 'stored-1' } as const
        await connection.resume(binding)
        if (field === 'exitCode') {
          children[0].exitCode = 0
        } else {
          children[0].signalCode = 'SIGTERM'
        }
        await connection.resume(binding)
        await expect(connection.read()).resolves.toEqual({})
        expect(spawnProcess).toHaveBeenCalledTimes(2)
        expect(createSocket.mock.calls[1]).not.toEqual(createSocket.mock.calls[0])
      } finally {
        await connection.close()
      }
    }
  )
})
