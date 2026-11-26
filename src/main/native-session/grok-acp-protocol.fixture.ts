import { EventEmitter } from 'node:events'
import {
  GROK_ROOM_MCP_CALL_METHOD,
  GROK_ROOM_MCP_LEGACY_CALL_METHOD,
  GROK_ROOM_MCP_META_KEY
} from './grok-acp-mcp'

type Frame = {
  jsonrpc: '2.0'
  id?: string
  method?: string
  params?: Record<string, unknown>
  result?: unknown
  error?: unknown
}

export class FakeGrokChild extends EventEmitter {
  stdout = new EventEmitter()
  stderr = new EventEmitter()
  killed = false
  writes: Frame[] = []
  promptId: string | null = null
  private sessionId = ''
  roomMcpServerId: string | null = null
  roomMcpServerName: string | null = null
  constructor(
    private readonly behavior: {
      createdSessionId?: string
      replayHistory?: boolean
      invokeTool?: boolean
      requestPermission?: boolean
      requestOwnedToolPermission?: boolean
      requestUserPermission?: boolean
      legacyMcpCallMethod?: boolean
      holdPrompt?: boolean
    } = {}
  ) {
    super()
  }

  stdin = {
    write: (value: string) => {
      if (this.killed) {
        return false
      }
      const frame: Frame = JSON.parse(value)
      this.writes.push(frame)
      if (frame.method) {
        this.handleRequest(frame)
      } else {
        this.handleResponse(frame)
      }
      return true
    }
  }

  kill(): boolean {
    this.killed = true
    queueMicrotask(() => {
      this.emit('exit', 0)
      this.emit('close', 0)
    })
    return true
  }

  private handleRequest(frame: Frame): void {
    const meta = frame.params?._meta
    const servers =
      meta && typeof meta === 'object' && GROK_ROOM_MCP_META_KEY in meta
        ? meta[GROK_ROOM_MCP_META_KEY]
        : null
    if (Array.isArray(servers)) {
      const entry = servers[0]
      this.roomMcpServerId = typeof entry?.serverId === 'string' ? entry.serverId : null
      this.roomMcpServerName = typeof entry?.name === 'string' ? entry.name : null
    }
    if (frame.method === 'initialize') {
      this.respond(frame.id, { protocolVersion: 1 })
      return
    }
    if (frame.method === 'session/new') {
      this.sessionId = this.behavior.createdSessionId ?? 'grok-created-1'
      this.respond(frame.id, { sessionId: this.sessionId })
      return
    }
    if (frame.method === 'session/load') {
      this.sessionId = typeof frame.params?.sessionId === 'string' ? frame.params.sessionId : ''
      if (this.behavior.replayHistory) {
        this.notify('session/update', {
          update: {
            sessionUpdate: 'user_message_chunk',
            content: { type: 'text', text: '历史问题' }
          }
        })
        this.notify('session/update', {
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: '历史回答' }
          }
        })
      }
      this.respond(frame.id, {})
      return
    }
    if (frame.method === 'session/prompt') {
      this.promptId = frame.id ?? null
      if (this.behavior.holdPrompt) {
        return
      }
      if (this.behavior.requestOwnedToolPermission) {
        this.request('permission-1', 'session/request_permission', {
          sessionId: this.sessionId,
          toolCall: {
            toolCallId: 'use-tool-1',
            title: 'Use Room tool',
            kind: 'execute',
            rawInput: {
              variant: 'UseTool',
              tool_name: `${this.roomMcpServerName}__room_send_message`,
              tool_input: {}
            }
          },
          options: [
            { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
            { optionId: 'allow-always', name: 'Allow always', kind: 'allow_always' }
          ]
        })
      } else if (this.behavior.requestUserPermission) {
        this.request('permission-1', 'session/request_permission', {
          sessionId: this.sessionId,
          toolCall: { toolCallId: 'edit-1', title: 'Edit file', kind: 'edit' },
          options: [{ optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' }]
        })
      } else if (this.behavior.requestPermission) {
        this.request('permission-1', 'session/request_permission', {})
      } else if (this.behavior.invokeTool) {
        this.sdkCall('sdk-init', {
          jsonrpc: '2.0',
          id: 'mcp-init',
          method: 'initialize',
          params: { protocolVersion: '2025-06-18' }
        })
      } else {
        this.finishPrompt()
      }
      return
    }
    if (frame.method === 'session/cancel') {
      this.respond(frame.id, {})
    }
  }

  private handleResponse(frame: Frame): void {
    if (frame.id === 'sdk-init') {
      this.sdkCall('sdk-list', {
        jsonrpc: '2.0',
        id: 'mcp-list',
        method: 'tools/list',
        params: {}
      })
      return
    }
    if (frame.id === 'sdk-list') {
      this.sdkCall('sdk-call', {
        jsonrpc: '2.0',
        id: 'mcp-call-1',
        method: 'tools/call',
        params: {
          name: 'room_send_message',
          arguments: { message: '你好', managedAgentId: 'forged' }
        }
      })
      return
    }
    if (frame.id === 'sdk-call' || frame.id === 'permission-1') {
      this.finishPrompt()
    }
  }

  private finishPrompt(): void {
    queueMicrotask(() => {
      this.notify('session/update', {
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: '收到' }
        }
      })
      this.respond(this.promptId ?? undefined, {
        stopReason: this.behavior.requestPermission ? 'cancelled' : 'end_turn'
      })
    })
  }

  private sdkCall(id: string, message: Record<string, unknown>): void {
    this.request(
      id,
      this.behavior.legacyMcpCallMethod
        ? GROK_ROOM_MCP_LEGACY_CALL_METHOD
        : GROK_ROOM_MCP_CALL_METHOD,
      {
        serverId: this.roomMcpServerId,
        message
      }
    )
  }

  private request(id: string, method: string, params: Record<string, unknown>): void {
    queueMicrotask(() =>
      this.stdout.emit('data', `${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    )
  }

  private notify(method: string, params: Record<string, unknown>): void {
    this.stdout.emit('data', `${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`)
  }

  private respond(id: string | undefined, result: unknown): void {
    queueMicrotask(() =>
      this.stdout.emit('data', `${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`)
    )
  }
}
