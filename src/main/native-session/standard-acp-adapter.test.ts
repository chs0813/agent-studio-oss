import { spawnNativeSessionProcess, type NativeSessionSpawn } from './native-session-process'
import { AcpJsonRpcConnection } from './acp-json-rpc-connection'
import { mkdtempSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { StandardAcpAdapter } from './standard-acp-adapter'
import type { StandardAcpProfile, StandardAcpOptions } from './standard-acp-profile'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { RoomMcpHttpEndpoint } from './room-mcp-http-endpoint'

const child = resolve(__dirname, 'standard-acp-child.fixture.mjs')
const cwd = tmpdir()
let adapter: StandardAcpAdapter | null = null
const endpoint = new RoomMcpHttpEndpoint()
afterEach(async () => {
  await adapter?.close()
  adapter = null
  endpoint.close()
})

function fixture(overrides: Partial<StandardAcpProfile> = {}, options: StandardAcpOptions = {}) {
  const log = join(mkdtempSync(join(tmpdir(), 'standard-acp-')), 'requests.jsonl')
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
    attachmentInput: {
      image: 'provider_content',
      file: 'local_path_reference',
      directory: 'local_path_reference'
    },
    ...overrides
  }
  adapter = new StandardAcpAdapter(profile, { endpoint, ...options })
  const frame = z.object({ method: z.string(), params: z.record(z.string(), z.unknown()) })
  const requests = () =>
    readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => frame.parse(JSON.parse(line)))
  return { adapter, requests }
}

function toolSet(): NativeSessionToolSet {
  return {
    signal: new AbortController().signal,
    namespaceKey: 'room-a',
    definitions: [],
    execute: vi.fn()
  }
}

describe('StandardAcpAdapter', () => {
  it('keeps OpenCode controls read-only in a running owner, then refreshes them when idle', async () => {
    const { adapter } = fixture({ agent: 'opencode' })
    const binding = { agent: 'opencode', sessionId: 'controls-busy', cwd }
    const original = AcpJsonRpcConnection.prototype.request
    let finish: (result: unknown) => void = () => {}
    const request = vi
      .spyOn(AcpJsonRpcConnection.prototype, 'request')
      .mockImplementation(function (this: AcpJsonRpcConnection, method, params) {
        return method === 'session/prompt'
          ? new Promise((resolve) => {
              finish = resolve
            })
          : original.call(this, method, params)
      })
    const beforeSend = vi.fn()
    const turn = adapter.send(binding, 'keep running', { beforeSend })
    try {
      await vi.waitFor(() => expect(beforeSend).toHaveBeenCalledOnce())
      const snapshot = await adapter.getSessionControls({ ...binding, cwd: '/another-directory' })
      expect(snapshot.options.length).toBeGreaterThan(0)
      expect(snapshot.options.every((option) => !option.settable)).toBe(true)
      finish({ stopReason: 'end_turn' })
      await turn
      expect(
        (await adapter.getSessionControls(binding)).options.some((option) => option.settable)
      ).toBe(true)
    } finally {
      finish({ stopReason: 'end_turn' })
      await turn
      request.mockRestore()
    }
  })

  it('uses a separate process per SID and never applies changed refs from a history/control read', async () => {
    let selected: StudioMcpResolvedServer[] = [
      { name: 'notes', server: { transport: 'stdio', command: 'fixture', args: [] } }
    ]
    const resolveMcpServers = vi.fn(async (binding: { managedAgentId?: string | null }) =>
      binding.managedAgentId === 'a' ? selected : []
    )
    const { adapter, requests } = fixture({}, { resolveMcpServers })
    const first = {
      agent: 'hermes' as const,
      managedAgentId: 'a',
      sessionId: 'same-profile-a',
      cwd
    }
    const other = { ...first, managedAgentId: 'b', sessionId: 'same-profile-b' }
    await adapter.send(first, 'first')
    await adapter.send(other, 'peer')
    expect(requests().filter((frame) => frame.method === 'initialize')).toHaveLength(2)
    expect(
      requests().find(
        (frame) => frame.method === 'session/load' && frame.params.sessionId === other.sessionId
      )?.params.mcpServers
    ).toEqual([])
    selected = []
    const beforeRead = resolveMcpServers.mock.calls.length
    await adapter.getSessionControls(first)
    expect(resolveMcpServers).toHaveBeenCalledTimes(beforeRead)
    expect(requests().filter((frame) => frame.method === 'initialize')).toHaveLength(2)
    await adapter.send({ ...first, model: 'stale-seed' }, 'next')
    await adapter.send(other, 'peer again')
    expect(requests().filter((frame) => frame.method === 'initialize')).toHaveLength(3)
    expect(
      requests()
        .filter((frame) => frame.method === 'session/set_model')
        .some((frame) => frame.params.modelId === 'stale-seed')
    ).toBe(false)
    expect(
      requests().filter(
        (frame) => frame.method === 'session/load' && frame.params.sessionId === other.sessionId
      )
    ).toHaveLength(1)
  })
  it.each(['hermes', 'agy'] as const)(
    'opens %s history using the chat workspace and identity',
    async (agent) => {
      const spawnProcess = vi.fn<NativeSessionSpawn>(spawnNativeSessionProcess)
      const { adapter } = fixture({ agent }, { spawnProcess })
      await adapter.resume({ agent, cwd, sessionId: 'chat-session', workspaceId: 'chat-workspace' })
      expect(spawnProcess.mock.calls[0]?.[2].env).toMatchObject({
        ORCA_AGENT_SESSION_ID: 'chat-session',
        ORCA_AGENT_WORKSPACE_ID: 'chat-workspace'
      })
    }
  )

  it('adds and clears per-Agent MCP only through safe original ACP session setup', async () => {
    let selected: StudioMcpResolvedServer[] = [
      {
        name: 'notes',
        server: {
          transport: 'stdio',
          command: 'fixture-mcp',
          args: ['--read'],
          env: { FIXTURE: 'value' }
        }
      }
    ]
    const { adapter, requests } = fixture({}, { resolveMcpServers: async () => selected })
    const created = await adapter.createSession({ agent: 'hermes', sessionId: '', cwd })
    const binding = { agent: 'hermes' as const, sessionId: created.runtimeSessionId, cwd }
    expect(requests().find((frame) => frame.method === 'session/new')?.params.mcpServers).toEqual([
      {
        name: 'notes',
        command: 'fixture-mcp',
        args: ['--read'],
        env: [{ name: 'FIXTURE', value: 'value' }]
      }
    ])
    await adapter.send(binding, 'first')
    expect(requests().filter((frame) => frame.method === 'session/new')).toHaveLength(1)
    expect(requests().findLast((frame) => frame.method === 'session/load')?.params).toMatchObject({
      sessionId: created.runtimeSessionId,
      mcpServers: [
        {
          name: 'notes',
          command: 'fixture-mcp',
          args: ['--read'],
          env: [{ name: 'FIXTURE', value: 'value' }]
        }
      ]
    })
    await adapter.send(binding, 'same process')
    expect(requests().filter((frame) => frame.method === 'session/load')).toHaveLength(1)
    selected = []
    await adapter.send(binding, 'second')
    expect(
      requests().findLast((frame) => frame.method === 'session/load')?.params.mcpServers
    ).toEqual([])
    expect(
      (await adapter.getSessionControls(binding)).options.find((option) => option.id === 'model')
        ?.kind
    ).toMatchObject({
      type: 'select',
      currentValue: 'gateway-auto'
    })
  })

  it('refuses unadvertised HTTP support before submitting an added MCP session', async () => {
    const { adapter, requests } = fixture(
      {},
      {
        resolveMcpServers: async () => [
          { name: 'notes', server: { transport: 'http', url: 'https://fixture.invalid/mcp' } }
        ]
      }
    )
    await expect(adapter.createSession({ agent: 'hermes', sessionId: '', cwd })).rejects.toThrow(
      'studio_mcp_transport_unverified'
    )
    expect(requests().some((frame) => frame.method === 'session/new')).toBe(false)
  })
  it('creates a Room session with its MCP server, in the unattended mode, and runs a turn', async () => {
    const { adapter, requests } = fixture()
    const created = await adapter.createSession({ agent: 'hermes', sessionId: '', cwd }, toolSet())
    expect(created).toMatchObject({
      runtimeSessionId: 'local-new-1',
      providerSessionId: 'local-new-1',
      transcriptPath: '/sessions/local-new-1.json'
    })
    const sent = await adapter.sendWithReceipt(
      { agent: 'hermes', sessionId: 'local-new-1', cwd },
      'hello',
      { beforeSend: () => undefined }
    )
    expect(sent.turnId).toMatch(/^hermes-acp:/)
    const methods = requests()
    const create = methods.find((frame) => frame.method === 'session/new')
    expect(create?.params.mcpServers).toEqual([
      expect.objectContaining({ type: 'http', name: 'studio_room' })
    ])
    expect(methods.find((frame) => frame.method === 'session/set_mode')?.params).toMatchObject({
      modeId: 'accept_edits'
    })
    expect(methods.filter((frame) => frame.method === 'session/prompt')).toHaveLength(1)
  })

  it('reports execution from its own bridge: live during a turn, exited after, unverifiable unseen', async () => {
    const { adapter } = fixture()
    const binding = { agent: 'hermes', sessionId: 'local-new-1', cwd } as const
    expect(await adapter.inspectExecutionState(binding)).toBe('unverifiable')
    await adapter.createSession({ agent: 'hermes', sessionId: '', cwd }, toolSet())
    let during: string | null = null
    await adapter.sendWithReceipt(binding, 'hello', {
      beforeSend: () => {
        void adapter.inspectExecutionState(binding).then((state) => {
          during = state
        })
      }
    })
    expect(during).toBe('live')
    expect(await adapter.inspectExecutionState(binding)).toBe('exited')
    expect(await adapter.inspectExecutionState({ ...binding, sessionId: 'other' })).toBe(
      'unverifiable'
    )
  })

  it('reads history without a directory, then reopens in the directory a turn names', async () => {
    const { adapter, requests } = fixture()
    await adapter.readHistory({ agent: 'hermes', sessionId: 'existing-2' }, 10)
    await adapter.send({ agent: 'hermes', sessionId: 'existing-2', cwd }, 'hi', {
      beforeSend: () => undefined
    })
    const loads = requests().filter((frame) => frame.method === 'session/load')
    expect(loads.map((frame) => frame.params.cwd)).toEqual([homedir(), cwd])
  })

  it('loads an existing session without tools or a mode change and replays its history', async () => {
    const { adapter, requests } = fixture()
    const resumed = await adapter.resume({ agent: 'hermes', sessionId: 'existing-1', cwd })
    expect(resumed.messages.map((message) => message.role)).toEqual(['user', 'assistant'])
    const methods = requests()
    expect(methods.find((frame) => frame.method === 'session/load')?.params).toMatchObject({
      sessionId: 'existing-1',
      mcpServers: []
    })
    expect(methods.some((frame) => frame.method === 'session/set_mode')).toBe(false)
    // The loaded session's own model is selected again so its provider resolves.
    expect(methods.find((frame) => frame.method === 'session/set_model')?.params).toMatchObject({
      sessionId: 'existing-1',
      modelId: 'gateway-auto'
    })
  })

  it('reloads changed host tool authority between turns and reuses an unchanged admitted snapshot', async () => {
    const { adapter, requests } = fixture()
    const binding = { agent: 'hermes' as const, sessionId: 'existing-1', cwd }
    const first = toolSet()
    const next = { ...toolSet(), namespaceKey: 'room-a:policy-2' }
    let current = first
    first.forNextTurn = () => current
    await adapter.resume(binding, first)
    expect(requests().filter((entry) => entry.method === 'session/load')).toHaveLength(1)
    current = next
    await adapter.send(binding, 'first turn after policy change')
    expect(requests().filter((entry) => entry.method === 'session/load')).toHaveLength(2)
    await adapter.send(binding, 'same policy')
    expect(requests().filter((entry) => entry.method === 'session/load')).toHaveLength(2)
    expect(requests().filter((entry) => entry.method === 'session/prompt')).toHaveLength(2)
  })

  it('answers controls reads from two views with different bindings without reopening the session', async () => {
    const { adapter, requests } = fixture({ agent: 'antigravity' })
    const chat = { agent: 'antigravity', sessionId: 'two-views', cwd, workspaceId: 'workspace-a' }
    const member = { agent: 'antigravity', sessionId: 'two-views', cwd: homedir() }
    await adapter.send(chat, 'first')
    for (let round = 0; round < 3; round += 1) {
      await adapter.getSessionControls(member)
      await adapter.getSessionControls({ ...chat, workspaceId: 'workspace-b' })
      await adapter.getSessionControls(chat)
    }
    expect(requests().filter((frame) => frame.method === 'initialize')).toHaveLength(1)
  })

  it('recycle restarts an idle server so the next turn starts a new process', async () => {
    const { adapter, requests } = fixture()
    const binding = { agent: 'hermes' as const, sessionId: 'existing-1', cwd }
    const starts = () => requests().filter((entry) => entry.method === 'initialize').length
    await adapter.send(binding, 'before switch')
    await adapter.send(binding, 'same account')
    expect(starts()).toBe(1)
    await adapter.recycle()
    expect(await adapter.inspectExecutionState(binding)).toBe('unverifiable')
    await adapter.send(binding, 'after switch')
    expect(starts()).toBe(2)
    expect(requests().filter((entry) => entry.method === 'session/load')).toHaveLength(2)
  })

  it('keeps approval-only tool calls of a profile out of the chat', async () => {
    const { adapter } = fixture({
      isApprovalShadowCall: (update) => update.status === 'pending'
    })
    const toolCalls: string[] = []
    adapter.onEvent((event) => {
      for (const block of event.message?.blocks ?? []) {
        if (block.type === 'tool-call') {
          toolCalls.push(`${block.callId}:${block.state}`)
        }
      }
    })
    await adapter.sendWithReceipt({ agent: 'hermes', sessionId: 'existing-3', cwd }, 'shadow', {
      beforeSend: () => undefined
    })
    expect(toolCalls).toEqual(['run-1:running', 'run-1:completed'])
  })
})
