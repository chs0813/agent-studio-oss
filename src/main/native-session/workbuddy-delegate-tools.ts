import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { NativeSessionDynamicTools } from './native-session-dynamic-tools'

const callSchema = z.object({
  sessionId: z.string(),
  toolCallId: z.string().min(1).max(200),
  toolId: z.string().min(1).max(400),
  input: z.unknown()
})

/** WorkBuddy's original ACP delegate route; the dedicated stdio owner supplies turn identity. */
export class WorkBuddyDelegateTools {
  private readonly registry = new NativeSessionDynamicTools()
  private tools: NativeSessionToolSet | undefined
  private registering: { tools: NativeSessionToolSet; result: Promise<void> } | null = null
  private toolNames = new Map<string, string>()
  private activeTurn: string | null = null

  constructor(private readonly binding: () => NativeSessionBinding) {}

  get registeredTools(): NativeSessionToolSet | undefined {
    return this.tools
  }

  async register(
    tools: NativeSessionToolSet,
    request: (method: string, params: Record<string, unknown>) => Promise<unknown>
  ): Promise<void> {
    if (tools.signal?.aborted) {
      throw new Error('native_tool_registration_closed')
    }
    if (this.tools && this.tools !== tools) {
      throw new Error('native_tool_binding_conflict')
    }
    if (this.tools) {
      return
    }
    if (this.registering) {
      if (this.registering.tools !== tools) {
        throw new Error('native_tool_binding_conflict')
      }
      return this.registering.result
    }
    const result = this.registerNative(tools, request).finally(() => {
      this.registering = null
    })
    this.registering = { tools, result }
    return result
  }

  private async registerNative(
    tools: NativeSessionToolSet,
    request: (method: string, params: Record<string, unknown>) => Promise<unknown>
  ): Promise<void> {
    const binding = this.binding()
    const identity = tools.namespaceKey
      ? createHash('sha256').update(tools.namespaceKey).digest('hex').slice(0, 32)
      : randomUUID().replaceAll('-', '')
    const providerId = `as-room-${identity}`
    const definitions = tools.definitions.map((tool) => ({
      ...tool,
      id: `${providerId}__${tool.name}`,
      requiresApproval: true
    }))
    this.registry.register(binding, tools)
    try {
      await request('_codebuddy.ai/delegateToolsChanged', {
        sessionId: binding.sessionId,
        providerId,
        changeType: 'added',
        tools: definitions
      })
      if (tools.signal?.aborted) {
        throw new Error('native_tool_registration_closed')
      }
      this.toolNames = new Map(definitions.map((tool) => [tool.id, tool.name]))
      this.tools = tools
    } catch (error) {
      this.registry.clear()
      throw error
    }
  }

  begin(turnId: string): void {
    if (!this.tools) {
      return
    }
    const binding = this.binding()
    this.registry.begin(binding)
    this.registry.acknowledge(binding.sessionId, turnId)
    this.activeTurn = turnId
  }

  end(): void {
    this.registry.end(this.binding().sessionId)
    this.activeTurn = null
  }

  async call(params: unknown): Promise<Record<string, unknown>> {
    const parsed = callSchema.safeParse(params)
    const binding = this.binding()
    const input = parsed.success ? parsed.data : null
    // The original SDK sends an empty sessionId; only this worker's bound SID may be substituted.
    if (
      !input ||
      (input.sessionId !== '' && input.sessionId !== binding.sessionId) ||
      !this.activeTurn
    ) {
      return { status: 'error', error: { message: 'native_tool_caller_denied' } }
    }
    const result = await this.registry.call({
      threadId: binding.sessionId,
      turnId: this.activeTurn,
      callId: input.toolCallId,
      tool: this.toolNames.get(input.toolId),
      arguments: input.input
    })
    return result.success
      ? { status: 'success', output: result.text }
      : { status: 'error', error: { message: result.text } }
  }

  clear(): void {
    this.end()
    this.registry.clear()
  }
}
