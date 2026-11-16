import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, vi, type Mock } from 'vitest'
import Database from '../sqlite/sync-database'
import { HermesGatewayAdapter } from './hermes-gateway'
import { HermesProfileRouterAdapter } from './hermes-profile-router'
import type { HermesGatewayOptions } from './hermes-gateway-options'

type Frame = { id: number; method: string; params: Record<string, unknown> }
const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) {
    close()
  }
})

/** A simulated WS peer with a real, isolated provider receipt database. */
export class HermesRoomProtocolPeer extends EventEmitter {
  readyState = 1
  sent: Frame[] = []
  storedId = 'hermes-room-b'
  runtimeId = 'hermes-runtime-b'
  status = 'idle'
  lastPrompt = ''
  onRequest?: (frame: Frame) => boolean
  constructor(readonly db: InstanceType<typeof Database>) {
    super()
  }

  send(raw: string): void {
    const frame = JSON.parse(raw) as Frame
    this.sent.push(frame)
    if (this.onRequest?.(frame)) {
      return
    }
    let result: unknown = {}
    if (frame.method === 'session.create' || frame.method === 'session.resume') {
      result = { session_id: this.runtimeId, stored_session_id: this.storedId, messages: [] }
    }
    if (frame.method === 'session.active_list') {
      result = {
        sessions: [{ id: this.runtimeId, session_key: this.storedId, status: this.status }]
      }
    }
    if (frame.method === 'prompt.submit') {
      this.status = 'working'
      this.lastPrompt = frame.params.text as string
      this.add('user', this.lastPrompt)
      result = { status: 'streaming' }
    }
    queueMicrotask(() => this.respond(frame.id, result))
  }

  respond(id: number, result: unknown): void {
    this.emit('message', JSON.stringify({ id, result }))
  }
  add(role: string, content: string, finish: string | null = null, session = this.storedId): void {
    this.db
      .prepare('INSERT INTO messages(session_id, role, content, finish_reason) VALUES(?,?,?,?)')
      .run(session, role, content, finish)
  }
  push(text = 'unverified push'): void {
    this.emit(
      'message',
      JSON.stringify({
        method: 'event',
        params: {
          type: 'message.complete',
          session_id: this.runtimeId,
          payload: { text }
        }
      })
    )
  }
  complete(text = 'Hermes durable answer'): void {
    this.add('assistant', text, 'stop')
    this.status = 'idle'
    this.push()
  }
  close(): void {
    this.readyState = 3
    this.emit('close')
  }
}

class HermesRoomChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  killed = false
  spawned = false
  kill: Mock<() => void> = vi.fn(() => {
    this.killed = true
  })
}

export function hermesRoomProtocolFixture(
  roleOptions: Pick<HermesGatewayOptions, 'resolveRoleContext' | 'recordRoleContext'> = {}
) {
  const home = mkdtempSync(join(tmpdir(), 'room-hermes-provider-'))
  const profile = 'research'
  const databasePath = join(home, 'profiles', profile, 'state.db')
  mkdirSync(dirname(databasePath), { recursive: true })
  const db = new Database(databasePath)
  db.exec(`CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT,
    content TEXT, finish_reason TEXT, tool_calls TEXT, active INTEGER DEFAULT 1)`)
  const peers: HermesRoomProtocolPeer[] = []
  let onRequest: HermesRoomProtocolPeer['onRequest']
  const children: HermesRoomChild[] = []
  cleanup.push(() => {
    db.close()
    rmSync(home, { recursive: true, force: true })
  })
  const createAdapter = () =>
    new HermesProfileRouterAdapter({
      createAdapter: (selectedProfile) => {
        if (selectedProfile !== profile) {
          throw new Error('test_profile_mismatch')
        }
        const peer = new HermesRoomProtocolPeer(db)
        peer.onRequest = onRequest
        const child = new HermesRoomChild()
        peers.push(peer)
        children.push(child)
        return new HermesGatewayAdapter({
          ...roleOptions,
          profile,
          hermesHome: home,
          spawnProcess: () => {
            child.spawned = true
            queueMicrotask(() => child.stdout.emit('data', 'HERMES_BACKEND_READY port=43123\n'))
            return child as never
          },
          createSocket: () => {
            queueMicrotask(() => peer.emit('open'))
            return peer
          }
        })
      }
    })
  return {
    profile,
    home,
    databasePath,
    db,
    peers,
    children,
    createAdapter,
    intercept: (handler: HermesRoomProtocolPeer['onRequest']) => {
      onRequest = handler
      for (const peer of peers) {
        peer.onRequest = handler
      }
    },
    get peer() {
      return peers.at(-1)!
    }
  }
}
