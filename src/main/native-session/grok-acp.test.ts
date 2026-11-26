import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
import { GrokAcpSessionAdapter } from './grok-acp'
import { FakeGrokChild } from './grok-acp-protocol.fixture'
import { grokAcpWorkspaceCwd } from './grok-acp-support'
import type * as GrokSessionCwdModule from './grok-session-cwd'

vi.mock('./grok-session-cwd', async (importOriginal) => ({
  ...(await importOriginal<typeof GrokSessionCwdModule>()),
  resolveGrokSessionModel: vi.fn(() => 'grok-build')
}))
import { GrokAcpMcpServer, GROK_ROOM_MCP_META_KEY, GROK_ROOM_MCP_NAME_PREFIX } from './grok-acp-mcp'

const binding = {
  agent: 'grok',
  managedAgentId: 'grok-member',
  sessionId: 'grok-session-1',
  cwd: '/tmp/grok-room',
  model: 'grok-build'
} as const

function toolSet() {
  const execute = vi.fn<NativeSessionToolSet['execute']>(async () => ({
    success: true,
    text: 'delivered'
  }))
  const tools: NativeSessionToolSet = {
    definitions: [
      {
        name: 'room_send_message',
        description: 'Send one Room message',
        inputSchema: { type: 'object', properties: { message: { type: 'string' } } }
      }
    ],
    execute
  }
  return { execute, tools }
}

describe('Grok ACP session adapter', () => {
  it('answers controls reads from two views with different bindings without a new process', async () => {
    const children = [new FakeGrokChild(), new FakeGrokChild()]
    const spawned = vi.fn(() => children.shift())
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Existing RPC byte peers supply the process methods this adapter fixture uses.
    const adapter = new GrokAcpSessionAdapter({ spawnProcess: () => spawned() as never })
    const member = { ...binding, managedAgentId: undefined, cwd: '/tmp/grok-member-view' }
    try {
      await adapter.send(binding, 'first')
      for (let round = 0; round < 3; round += 1) {
        await adapter.getSessionControls(member)
        await adapter.getSessionControls(binding)
      }
      expect(spawned).toHaveBeenCalledOnce()
    } finally {
      await adapter.close()
    }
  })

  it('does not reopen the session for a controls or history read while a send is loading it', async () => {
    const children = [new FakeGrokChild(), new FakeGrokChild()]
    const spawned = vi.fn(() => children.shift())
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const adapter = new GrokAcpSessionAdapter({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Existing RPC byte peers supply the process methods this adapter fixture uses.
      spawnProcess: () => spawned() as never,
      resolveMcpServers: async () => {
        await gate
        return []
      }
    })
    try {
      const sent = adapter.send(binding, 'after stop')
      await expect(
        adapter.getSessionControls({ ...binding, cwd: '/tmp/grok-member-view' })
      ).rejects.toThrow('native_session_busy')
      // A history read (resume) from the chat view must not reopen it either.
      await expect(adapter.resume({ ...binding, cwd: '/tmp/grok-member-view' })).rejects.toThrow(
        'native_session_busy'
      )
      release()
      await sent
      expect(spawned).toHaveBeenCalledOnce()
    } finally {
      await adapter.close()
    }
  })

  it('isolates two Agent processes and defers a changed selection until the live Agent finishes', async () => {
    const firstA = new FakeGrokChild({ holdPrompt: true })
    const peerB = new FakeGrokChild()
    const nextA = new FakeGrokChild()
    const children = [firstA, peerB, nextA]
    let selected: StudioMcpResolvedServer[] = [
      { name: 'notes', server: { transport: 'stdio', command: 'fixture', args: [] } }
    ]
    const resolveMcpServers = vi.fn(async (value: { managedAgentId?: string | null }) =>
      value.managedAgentId === binding.managedAgentId ? selected : []
    )
    const adapter = new GrokAcpSessionAdapter({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Existing RPC byte peers supply the process methods this adapter fixture uses.
      spawnProcess: () => children.shift() as never,
      resolveMcpServers
    })
    const other = { ...binding, managedAgentId: 'peer-b', sessionId: 'grok-peer-b' }
    const firstTurn = adapter.send(binding, 'held first turn')
    try {
      await vi.waitFor(() => expect(firstA.promptId).not.toBeNull())
      expect(await adapter.inspectExecutionState(binding)).toBe('live')
      selected = []
      const beforeRead = resolveMcpServers.mock.calls.length
      await adapter.resume(binding)
      expect(resolveMcpServers).toHaveBeenCalledTimes(beforeRead)
      const controls = await adapter.getSessionControls({ ...binding, effort: 'high' })
      expect(controls.options.length).toBeGreaterThan(0)
      expect(controls.options.every((option) => !option.settable)).toBe(true)
      expect(firstA.killed).toBe(false)
      await adapter.send(other, 'peer turn')
      expect(
        peerB.writes.find((frame) => frame.method === 'session/load')?.params?.mcpServers
      ).toEqual([])
      firstA.stdout.emit(
        'data',
        `${JSON.stringify({ jsonrpc: '2.0', id: firstA.promptId, result: { stopReason: 'end_turn' } })}\n`
      )
      await firstTurn
      expect(await adapter.inspectExecutionState(binding)).toBe('exited')
      expect(
        (await adapter.getSessionControls(binding)).options.some((option) => option.settable)
      ).toBe(true)
      await adapter.send(binding, 'safe next turn')
      expect(firstA.killed).toBe(true)
      expect(peerB.killed).toBe(false)
      expect(
        nextA.writes.find((frame) => frame.method === 'session/load')?.params?.mcpServers
      ).toEqual([])
    } finally {
      await adapter.close()
      await firstTurn.catch(() => undefined)
    }
  })
  it('uses additional per-Agent MCP in original ACP load and clears it on the next safe turn', async () => {
    const first = new FakeGrokChild()
    const second = new FakeGrokChild()
    const children = [first, second]
    let selected: StudioMcpResolvedServer[] = [
      {
        name: 'notes',
        server: { transport: 'stdio', command: 'fixture-mcp', args: [], env: { VALUE: 'fixture' } }
      }
    ]
    const adapter = new GrokAcpSessionAdapter({
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Existing byte peer implements only the process methods this adapter fixture consumes.
      spawnProcess: () => children.shift() as never,
      resolveMcpServers: async () => selected
    })
    try {
      await adapter.send(binding, 'first')
      expect(
        first.writes.find((frame) => frame.method === 'session/load')?.params?.mcpServers
      ).toEqual([
        {
          name: 'notes',
          command: 'fixture-mcp',
          args: [],
          env: [{ name: 'VALUE', value: 'fixture' }]
        }
      ])
      selected = []
      await adapter.send(binding, 'second')
      expect(first.killed).toBe(true)
      expect(
        second.writes.findLast((frame) => frame.method === 'session/load')?.params?.mcpServers
      ).toEqual([])
    } finally {
      await adapter.close()
    }
  })
  it('loads a fresh tool snapshot between idle turns and retains the native session identity', async () => {
    const first = new FakeGrokChild()
    const second = new FakeGrokChild()
    const children = [first, second]
    const spawnProcess = vi.fn(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The existing byte peer supplies the transport; no OS process is spawned.
      () => children.shift() as never
    )
    const { tools } = toolSet()
    const next: NativeSessionToolSet = { ...tools, namespaceKey: 'policy-2' }
    let current = tools
    tools.forNextTurn = () => current
    const adapter = new GrokAcpSessionAdapter({ spawnProcess, resolveTools: () => current })
    try {
      await adapter.send(binding, 'first policy')
      current = next
      await adapter.send(binding, 'new policy')
      expect(spawnProcess).toHaveBeenCalledTimes(2)
      expect(first.killed).toBe(true)
      expect(
        second.writes.find((frame) => frame.method === 'session/load')?.params?.sessionId
      ).toBe(binding.sessionId)
      await adapter.send(binding, 'same new policy')
      expect(spawnProcess).toHaveBeenCalledTimes(2)
    } finally {
      await adapter.close()
    }
  })
  it('sends a changed tier on the original native model without restarting an unchanged session', async () => {
    const first = new FakeGrokChild()
    const second = new FakeGrokChild()
    const children = [first, second]
    const spawnProcess = vi.fn(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: FakeGrokChild implements the child-process methods used by this adapter fixture.
      (_program: string, _args: readonly string[]) => children.shift() as never
    )
    const adapter = new GrokAcpSessionAdapter({
      spawnProcess,
      resolveSessionModel: () => 'agent-gateway/auto'
    })
    try {
      await adapter.send({ ...binding, model: 'agent-gateway-auto' }, '第一轮')
      const beforeSend = vi.fn()
      await expect(
        adapter.send({ ...binding, model: 'grok-4.6' }, '切换模型后的下一轮', { beforeSend })
      ).resolves.toBeUndefined()
      expect(beforeSend).toHaveBeenCalledOnce()
      expect(spawnProcess).toHaveBeenCalledTimes(1)
      expect(first.killed).toBe(false)
      expect(second.writes).toEqual([])
      await adapter.send({ ...binding, model: 'agent-gateway-auto' }, '继续原模型')
      expect(first.writes.filter((frame) => frame.method === 'session/prompt')).toHaveLength(3)
    } finally {
      await adapter.close()
    }
  })

  it('creates a durable provider session and closes the one-shot bridge', async () => {
    const child = new FakeGrokChild({ createdSessionId: 'provider-session-created' })
    const adapter = new GrokAcpSessionAdapter({ spawnProcess: () => child as never })
    try {
      await expect(adapter.createSession({ ...binding, sessionId: '' })).resolves.toEqual({
        runtimeSessionId: 'provider-session-created',
        messages: []
      })
      expect(child.killed).toBe(true)
    } finally {
      await adapter.close()
    }
  })

  it.each([
    { selected: 'MiniMax-M3', expected: 'MiniMax-M3' },
    { selected: 'agent-gateway-auto', expected: 'agent-gateway-auto' }
  ])(
    'pins $selected into session creation instead of relying on a later switch',
    async ({ selected, expected }) => {
      // Grok persists the creation-time model; a relaunch flag cannot change it.
      const child = new FakeGrokChild({ createdSessionId: 'pinned-model-session' })
      const spawnProcess = vi.fn(() => child as never)
      const adapter = new GrokAcpSessionAdapter({ spawnProcess })
      try {
        await adapter.createSession({ ...binding, sessionId: '', model: selected })
        const spawnArgs = (spawnProcess.mock.calls[0] as unknown as [string, string[]])[1]
        expect(spawnArgs).toEqual(expect.arrayContaining(['--model', expected]))
        expect(child.writes.some((frame) => frame.method === 'session/new')).toBe(true)
      } finally {
        await adapter.close()
      }
    }
  )

  it('loads history and exposes Room tools through the authenticated reverse MCP channel', async () => {
    const child = new FakeGrokChild({ replayHistory: true, invokeTool: true })
    const spawnProcess = vi.fn(() => child as never)
    const adapter = new GrokAcpSessionAdapter({ spawnProcess })
    const { execute, tools } = toolSet()
    const events: unknown[] = []
    adapter.onEvent((event) => events.push(event))
    try {
      const resumed = await adapter.resume(binding, tools)
      expect(resumed.messages.map((message) => message.blocks[0])).toEqual([
        { type: 'text', text: '历史问题' },
        { type: 'text', text: '历史回答' }
      ])
      await expect(adapter.readHistory(binding, 10)).resolves.toHaveLength(2)
      await expect(adapter.readHistory(binding, 0)).resolves.toEqual([])
      const receipt = await adapter.sendWithReceipt(binding, '请发送消息')
      expect(receipt.turnId).toMatch(/^grok-acp:/)
      expect(await adapter.readHistory(binding, 1)).toEqual([
        expect.objectContaining({
          id: `${receipt.turnId}:assistant`,
          turnId: receipt.turnId,
          role: 'assistant',
          blocks: [{ type: 'text', text: '收到' }]
        })
      ])
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          binding,
          turnId: receipt.turnId,
          callId: 'mcp-call-1',
          tool: 'room_send_message',
          arguments: { message: '你好', managedAgentId: 'forged' }
        })
      )
      expect(execute.mock.calls[0][0].isCurrent()).toBe(false)
      const setup = child.writes.find((frame) => frame.method === 'session/load')
      const setupMeta = setup?.params?._meta as Record<string, unknown> | undefined
      const server = (
        setupMeta?.[GROK_ROOM_MCP_META_KEY] as { name: string; serverId: string }[] | undefined
      )?.[0]
      expect(server?.name).toMatch(new RegExp(`^${GROK_ROOM_MCP_NAME_PREFIX}`))
      expect(`${server?.name}__room_reply_to_message`.length).toBeLessThanOrEqual(64)
      expect(server?.serverId).toMatch(/^agent-studio-room:/)
      const spawnArgs = (spawnProcess.mock.calls[0] as unknown as [string, string[]])[1]
      expect(spawnArgs).toEqual([
        '--permission-mode',
        'bypassPermissions',
        '--allow',
        `MCPTool(${server?.name}__*)`,
        'agent',
        '--no-leader',
        '--model',
        'grok-build',
        'stdio'
      ])
      const initializeReply = child.writes.find((frame) => frame.id === 'sdk-init')
      expect(initializeReply?.result).toEqual(
        expect.objectContaining({
          jsonrpc: '2.0',
          id: 'mcp-init',
          result: expect.objectContaining({
            serverInfo: { name: server?.name, version: '1.0.0' }
          })
        })
      )
      const toolReply = child.writes.find((frame) => frame.id === 'sdk-call')
      expect(toolReply?.result).toEqual({
        jsonrpc: '2.0',
        id: 'mcp-call-1',
        result: { content: [{ type: 'text', text: 'delivered' }] }
      })
      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ lifecycle: expect.objectContaining({ state: 'completed' }) })
        ])
      )
    } finally {
      await adapter.close()
    }
  })

  it('resolves the provider-owned cwd before loading a binding that omitted it', async () => {
    const child = new FakeGrokChild()
    const spawnProcess = vi.fn(() => child as never)
    const resolveSessionCwd = vi.fn(() => '/tmp/grok-provider-workspace')
    const adapter = new GrokAcpSessionAdapter({ spawnProcess, resolveSessionCwd })
    const bindingWithoutCwd = { ...binding, cwd: undefined }
    try {
      await expect(adapter.resume(bindingWithoutCwd)).resolves.toMatchObject({
        runtimeSessionId: binding.sessionId
      })
      expect(resolveSessionCwd).toHaveBeenCalledWith(binding.sessionId)
      expect(spawnProcess).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Array),
        expect.objectContaining({ cwd: '/tmp/grok-provider-workspace' })
      )
      expect(child.writes.find((frame) => frame.method === 'session/load')?.params?.cwd).toBe(
        '/tmp/grok-provider-workspace'
      )
    } finally {
      await adapter.close()
    }
  })

  it('loads a moved session in its persisted cwd and names the new workspace in the prompt', async () => {
    const child = new FakeGrokChild()
    const spawnProcess = vi.fn(() => child as never)
    const adapter = new GrokAcpSessionAdapter({
      spawnProcess,
      resolveSessionCwd: () => '/tmp/another-workspace'
    })
    try {
      await expect(adapter.resume(binding)).resolves.toMatchObject({
        runtimeSessionId: binding.sessionId
      })
      expect(spawnProcess).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(Array),
        expect.objectContaining({ cwd: '/tmp/another-workspace' })
      )
      expect(child.writes.find((frame) => frame.method === 'session/load')?.params?.cwd).toBe(
        '/tmp/another-workspace'
      )
      expect(grokAcpWorkspaceCwd(binding, {})).toBe(binding.cwd)
    } finally {
      await adapter.close()
    }
  })

  it('accepts the underscore-prefixed reverse MCP method emitted by Grok 1.0.13', async () => {
    const child = new FakeGrokChild({ invokeTool: true, legacyMcpCallMethod: true })
    const adapter = new GrokAcpSessionAdapter({ spawnProcess: () => child as never })
    const { execute, tools } = toolSet()
    try {
      await adapter.resume(binding, tools)
      await adapter.sendWithReceipt(binding, '请发送消息')
      expect(execute).toHaveBeenCalledTimes(1)
    } finally {
      await adapter.close()
    }
  })

  it('retains the Room tool set when a newly created conversation sends before a separate resume', async () => {
    const creator = new FakeGrokChild({ createdSessionId: 'new-room-session' })
    const sender = new FakeGrokChild({ invokeTool: true })
    const spawnProcess = vi
      .fn()
      .mockReturnValueOnce(creator as never)
      .mockReturnValueOnce(sender as never)
    const adapter = new GrokAcpSessionAdapter({ spawnProcess })
    const { execute, tools } = toolSet()
    tools.namespaceKey = 'room-a:agent-a'
    try {
      const created = await adapter.createSession({ ...binding, sessionId: '' }, tools)
      const createdMeta = creator.writes.find((frame) => frame.method === 'session/new')?.params
        ?._meta
      expect(createdMeta).toBeDefined()
      await adapter.sendWithReceipt({ ...binding, sessionId: created.runtimeSessionId }, '直接发送')
      expect(execute).toHaveBeenCalledTimes(1)
      expect(sender.writes.find((frame) => frame.method === 'session/load')?.params?._meta).toEqual(
        createdMeta
      )
    } finally {
      await adapter.close()
    }
  })

  it('runs the delivery guard before the prompt reaches Grok', async () => {
    const child = new FakeGrokChild()
    const adapter = new GrokAcpSessionAdapter({ spawnProcess: () => child as never })
    try {
      await adapter.resume(binding)
      await expect(
        adapter.sendWithReceipt(binding, 'stale', {
          beforeSend: () => {
            throw new Error('stale_room_turn')
          }
        })
      ).rejects.toThrow('stale_room_turn')
      expect(child.writes.some((frame) => frame.method === 'session/prompt')).toBe(false)
    } finally {
      await adapter.close()
    }
  })

  it('selects allow-once only for a permission request bound to the active Room tool', async () => {
    const child = new FakeGrokChild({ requestOwnedToolPermission: true })
    const adapter = new GrokAcpSessionAdapter({ spawnProcess: () => child as never })
    const { tools } = toolSet()
    try {
      await adapter.resume(binding, tools)
      await adapter.sendWithReceipt(binding, 'needs Room permission')
      expect(child.writes.find((frame) => frame.id === 'permission-1')?.result).toEqual({
        outcome: { outcome: 'selected', optionId: 'allow-once' }
      })
    } finally {
      await adapter.close()
    }
  })

  it('routes Room turns to the exact per-session MCP namespace', async () => {
    const child = new FakeGrokChild()
    const adapter = new GrokAcpSessionAdapter({ spawnProcess: () => child as never })
    const { tools } = toolSet()
    try {
      await adapter.resume(binding, tools)
      await adapter.sendWithReceipt(binding, '原始 Room 消息')
      const prompt = child.writes.find((frame) => frame.method === 'session/prompt')
      expect(prompt?.params?.prompt).toEqual([
        { type: 'text', text: expect.stringContaining('原始 Room 消息') }
      ])
      expect(prompt?.params?.prompt).toMatchObject([
        {
          text: expect.stringContaining(
            `Studio session working directory: ${JSON.stringify(binding.cwd)}`
          )
        }
      ])
      const loaded = child.writes.find((frame) => frame.method === 'session/load')
      const meta = loaded?.params?._meta
      expect(meta).toMatchObject({
        rules: expect.stringContaining(`${child.roomMcpServerName}__room_send_message`)
      })
      expect(JSON.stringify(meta)).toContain(
        'other task tools require their own provider permissions'
      )
    } finally {
      await adapter.close()
    }
  })

  it('rejects permission escalation outside the exact session, server, tool, and allow-once option', () => {
    const { tools } = toolSet()
    const server = new GrokAcpMcpServer(binding, tools)
    const meta = server.sessionMeta()[GROK_ROOM_MCP_META_KEY] as { name: string }[]
    const request = {
      sessionId: binding.sessionId,
      toolCall: {
        rawInput: {
          variant: 'UseTool',
          tool_name: `${meta[0]!.name}__room_send_message`,
          tool_input: {}
        }
      },
      options: [
        { optionId: 'once', kind: 'allow_once' },
        { optionId: 'always', kind: 'allow_always' }
      ]
    }
    expect(server.permissionOptionId(request)).toBeNull()
    server.begin('turn-1')
    expect(server.permissionOptionId(request)).toBe('once')
    expect(server.permissionOptionId({ ...request, sessionId: 'other-session' })).toBeNull()
    expect(
      server.permissionOptionId({
        ...request,
        toolCall: { rawInput: { ...request.toolCall.rawInput, tool_name: 'other__tool' } }
      })
    ).toBeNull()
    expect(
      server.permissionOptionId({
        ...request,
        toolCall: {
          rawInput: {
            ...request.toolCall.rawInput,
            tool_name: `${meta[0]!.name}__unknown_tool`
          }
        }
      })
    ).toBeNull()
    expect(server.permissionOptionId({ ...request, options: [request.options[1]!] })).toBeNull()
    server.end('turn-1')
    expect(server.permissionOptionId(request)).toBeNull()
  })

  it('cancels unowned ACP permission requests instead of approving provider tools', async () => {
    const child = new FakeGrokChild({ requestPermission: true })
    const adapter = new GrokAcpSessionAdapter({ spawnProcess: () => child as never })
    const states: string[] = []
    adapter.onEvent((event) => {
      if (event.lifecycle) {
        states.push(event.lifecycle.state)
      }
    })
    try {
      await adapter.resume(binding)
      await expect(adapter.sendWithReceipt(binding, 'needs permission')).rejects.toThrow(
        'grok_turn_interrupted'
      )
      expect(child.writes.find((frame) => frame.id === 'permission-1')?.result).toEqual({
        outcome: { outcome: 'cancelled' }
      })
      expect(states).toContain('interrupted')
      expect(states).not.toContain('completed')
    } finally {
      await adapter.close()
    }
  })
})
