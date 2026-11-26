import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { StandardAcpAdapter } from './standard-acp-adapter'
import type { StandardAcpProfile } from './standard-acp-profile'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { RoomMcpHttpEndpoint } from './room-mcp-http-endpoint'
import { listNativeSessionBackgroundWork } from './native-session-background-registry'

const child = resolve(__dirname, 'standard-acp-child.fixture.mjs')
const cwd = tmpdir()
const endpoint = new RoomMcpHttpEndpoint()
let adapter: StandardAcpAdapter | null = null
afterEach(async () => {
  await adapter?.close()
  adapter = null
  endpoint.close()
})

const notes: StudioMcpResolvedServer = {
  name: 'notes',
  server: { transport: 'stdio', command: 'fixture-mcp', args: [], env: {} }
}

it('sends after a controls read opened the session without its MCP, while the view keeps reading', async () => {
  const log = join(mkdtempSync(join(tmpdir(), 'standard-acp-resend-')), 'requests.jsonl')
  const profile: StandardAcpProfile = {
    agent: 'hermes',
    label: 'Test',
    launch: () => ({
      program: process.execPath,
      args: [child],
      env: { ...process.env, STANDARD_ACP_LOG: log }
    }),
    reselectModelOnLoad: true,
    toolSessionMode: 'accept_edits',
    transcriptPath: (id) => `/sessions/${id}.json`,
    attachmentInput: { image: 'none', file: 'none', directory: 'none' }
  }
  let mcp: StudioMcpResolvedServer[] = []
  adapter = new StandardAcpAdapter(profile, { endpoint, resolveMcpServers: async () => mcp })
  const created = await adapter.createSession({ agent: 'hermes', sessionId: '', cwd })
  const binding = { agent: 'hermes' as const, sessionId: created.runtimeSessionId, cwd }
  // The chat view opens the session first, from a controls read (no Room MCP).
  await adapter.getSessionControls(binding)
  // Like the renderer: every controls change re-reads the pickers and the history, from the
  // chat view's own binding (another workspace id than the queued send's).
  const view = { ...binding, workspaceId: 'chat-view' }
  const reads: Promise<unknown>[] = []
  const owned = adapter
  owned.onEvent((event) => {
    if (event.controlsChanged) {
      reads.push(owned.getSessionControls(view).catch((error: Error) => error.message))
      reads.push(owned.readHistory(view, 20).catch((error: Error) => error.message))
    }
  })
  mcp = [notes]
  await expect(owned.send(binding, 'resend')).resolves.toBeUndefined()
  await Promise.all(reads)
})

function testProfile(log: string): StandardAcpProfile {
  return {
    agent: 'hermes',
    label: 'Test',
    launch: () => ({
      program: process.execPath,
      args: [child],
      env: { ...process.env, STANDARD_ACP_LOG: log }
    }),
    transcriptPath: (id) => `/sessions/${id}.json`,
    attachmentInput: { image: 'none', file: 'none', directory: 'none' }
  }
}

const launches = (log: string) =>
  readFileSync(log, 'utf8')
    .split('\n')
    .filter((line) => line.includes('"method":"initialize"')).length

it('keeps the process whose agent still runs a command after its turn ended', async () => {
  const log = join(mkdtempSync(join(tmpdir(), 'standard-acp-background-')), 'requests.jsonl')
  let mcp: StudioMcpResolvedServer[] = []
  adapter = new StandardAcpAdapter(testProfile(log), {
    endpoint,
    resolveMcpServers: async () => mcp
  })
  const created = await adapter.createSession({ agent: 'hermes', sessionId: '', cwd })
  const binding = { agent: 'hermes' as const, sessionId: created.runtimeSessionId, cwd }
  await adapter.send(binding, 'start the background check')
  // The Agent reads working, not idle, while the command outlives its turn.
  const running = listNativeSessionBackgroundWork().map((work) => work.binding.sessionId)
  expect(running).toContain(binding.sessionId)
  const opened = launches(log)
  // The chat view reads with its own binding once the turn ended: it must not reopen the session.
  const view = { ...binding, workspaceId: 'chat-view' }
  await adapter.getSessionControls(view)
  await adapter.readHistory(view, 20)
  // An account change recycles idle servers; this one still works for the agent.
  await adapter.recycle()
  await adapter.getSessionControls(view)
  // A send whose tools changed waits for the background work rather than replacing its process.
  mcp = [notes]
  await adapter.send(binding, 'next')
  expect(launches(log)).toBe(opened)
})

it('delivers a chat-view send to the process that still runs a background command', async () => {
  const log = join(mkdtempSync(join(tmpdir(), 'standard-acp-background-send-')), 'requests.jsonl')
  adapter = new StandardAcpAdapter(testProfile(log), { endpoint })
  const created = await adapter.createSession({ agent: 'hermes', sessionId: '', cwd })
  // A room message opened the session without the chat view's workspace.
  const binding = { agent: 'hermes' as const, sessionId: created.runtimeSessionId, cwd }
  await adapter.send(binding, 'start the background check')
  const opened = launches(log)
  // The person then writes from the chat view, whose binding names its workspace.
  await expect(
    adapter.send({ ...binding, workspaceId: 'chat-view' }, 'reply while it waits')
  ).resolves.toBeUndefined()
  expect(launches(log)).toBe(opened)
})

it('answers a read after the turn from the open session without reopening it', async () => {
  const log = join(mkdtempSync(join(tmpdir(), 'standard-acp-idle-read-')), 'requests.jsonl')
  adapter = new StandardAcpAdapter(testProfile(log), { endpoint })
  const created = await adapter.createSession({ agent: 'hermes', sessionId: '', cwd })
  const binding = { agent: 'hermes' as const, sessionId: created.runtimeSessionId, cwd }
  await adapter.send(binding, 'hello')
  const opened = launches(log)
  const view = { ...binding, workspaceId: 'chat-view' }
  await adapter.getSessionControls(view)
  await adapter.readHistory(view, 20)
  expect(launches(log)).toBe(opened)
})

it('fails a turn whose closing reply is the agent sign-in error instead of completing it', async () => {
  const log = join(mkdtempSync(join(tmpdir(), 'standard-acp-signed-out-')), 'requests.jsonl')
  adapter = new StandardAcpAdapter(testProfile(log), { endpoint })
  const created = await adapter.createSession({ agent: 'hermes', sessionId: '', cwd })
  const binding = { agent: 'hermes' as const, sessionId: created.runtimeSessionId, cwd }
  const states: string[] = []
  adapter.onEvent((event) => {
    if (event.lifecycle) {
      states.push(event.error ? `${event.lifecycle.state}:error` : event.lifecycle.state)
    }
  })
  await adapter.send(binding, 'hello')
  const opened = launches(log)
  await expect(adapter.send(binding, 'signed-out turn')).rejects.toThrow(
    /拒绝了这一轮使用的登录凭证/
  )
  expect(states.at(-1)).toBe('interrupted:error')
  expect(states.slice(states.lastIndexOf('working'))).not.toContain('completed')
  // The retired process may still hold the rejected credential; the next send starts a new one.
  await expect(adapter.send(binding, 'again')).resolves.toBeUndefined()
  expect(launches(log)).toBe(opened + 1)
})

it('retires a process that lost the session model, so the next send runs in a fresh one', async () => {
  const log = join(mkdtempSync(join(tmpdir(), 'standard-acp-lost-model-')), 'requests.jsonl')
  adapter = new StandardAcpAdapter(testProfile(log), { endpoint })
  const created = await adapter.createSession({ agent: 'hermes', sessionId: '', cwd })
  const binding = { agent: 'hermes' as const, sessionId: created.runtimeSessionId, cwd }
  await adapter.send(binding, 'hello')
  const opened = launches(log)
  await expect(adapter.send(binding, 'lost-model turn')).rejects.toThrow(/不是登录问题/)
  await expect(adapter.send(binding, 'again')).resolves.toBeUndefined()
  expect(launches(log)).toBe(opened + 1)
})
