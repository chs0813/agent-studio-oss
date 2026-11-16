import { inspectCodexExecutionState } from './codex-execution-state'
import { refreshNativeToolSet } from './studio-session-tool-binding'
import { CodexSessionControls } from './codex-session-controls'
import { legacyManagedAgentRolePrompt, managedAgentRolePrompt } from './managed-agent-role-context'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type * as native from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { CodexAppServerConnection } from './codex-app-server-connection'
import { isCodexActiveWriterError, isCodexArchivedThreadError } from './codex-app-server-errors'
import * as codexProtocol from './codex-app-server-protocol'
import { rememberCodexThreadBinding } from './codex-thread-binding'
import { startCodexThread } from './codex-thread-start'
import { CodexMcpSessions } from './codex-mcp-sessions'
import { compileCodexInput } from './native-session-attachment-codec'
import { codexDurableTurnReply, readCodexRecentTurns } from './codex-durable-turn'
import { appendCodexTurn } from './codex-turn-append'

/** One official app-server owns all threads; thread identity outlives each turn. */
export class CodexAppServerAdapter
  extends CodexAppServerConnection
  implements native.NativeSessionAdapter
{
  private readonly pendingSends = new Map<string, number>()
  private readonly mcpSelections = new CodexMcpSessions(this.options.resolveMcpServers)

  appendInput: NonNullable<native.NativeSessionAdapter['appendInput']> = (binding, text, input) =>
    appendCodexTurn(binding, text, input, {
      activeTurnId: () => this.turnIds.get(binding.sessionId),
      request: (method, params) => this.request(method, params)
    })

  inspectExecutionState(binding: native.NativeSessionBinding) {
    return inspectCodexExecutionState(binding, {
      connection: () => this.connection,
      owned: () =>
        this.resumed.has(binding.sessionId) && !this.readOnlyThreads.has(binding.sessionId),
      busy: () => this.pendingSends.has(binding.sessionId) || this.turnIds.has(binding.sessionId),
      request: (method, params) => this.request(method, params)
    })
  }
  private readonly sessionControls = new CodexSessionControls({
    readOnly: (binding) => Boolean(this.sandboxMode(binding)),
    request: (method, params) => this.request(method, params),
    resume: (binding) => this.resume(binding),
    effort: (id) => this.reasoningEfforts.get(id),
    facts: (id) => this.getRuntimeFacts(id),
    remember: (binding, response) =>
      this.rememberRuntimeFacts(binding.sessionId, 'thread/resume', response),
    busy: (id) => this.turnIds.has(id),
    approvals: this.approvals,
    modelSettings: this.options.agentModelSettings
  })
  async getSessionControls(binding: native.NativeSessionBinding) {
    this.interactiveSessions.add(binding.sessionId)
    return this.sessionControls.read(binding)
  }
  setSessionControl(binding: native.NativeSessionBinding, id: string, value: SessionOptionValue) {
    return this.sessionControls.set(binding, id, value)
  }
  runSessionCommand(binding: native.NativeSessionBinding, command: string, argument?: string) {
    return this.sessionControls.command(binding, command, argument)
  }
  async respondSessionApproval(
    binding: native.NativeSessionBinding,
    requestId: string,
    optionId: string
  ): Promise<void> {
    this.approvals.respond(binding, requestId, optionId)
  }

  private sandboxMode(binding: native.NativeSessionBinding): 'read-only' | undefined {
    return this.options.resolveSandboxMode?.(binding) ?? this.options.sandboxMode
  }

  async resume(
    binding: native.NativeSessionBinding,
    tools?: NativeSessionToolSet
  ): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }> {
    await this.ensureConnected()
    if (!tools && !this.tools.registeredTools(binding.sessionId)) {
      tools = this.options.resolveTools?.(binding)
    }
    if (tools) {
      const previous = this.tools.registeredTools(binding.sessionId)
      if (previous && previous !== tools && refreshNativeToolSet(previous, binding) !== tools) {
        throw new Error('native_tool_binding_conflict')
      }
      // Native app-server accepts dynamicTools on thread/start, not thread/resume or turn/start.
      if (previous && JSON.stringify(previous.definitions) !== JSON.stringify(tools.definitions)) {
        throw new Error('native_tool_reconnect_required')
      }
      this.tools.register(binding, tools)
    }
    rememberCodexThreadBinding(this.bindings, binding)
    if (!this.resumed.has(binding.sessionId)) {
      this.mcpSelections.forget(binding.sessionId)
      try {
        const response = await this.request('thread/resume', {
          threadId: binding.sessionId,
          // Why: full history of a long thread can exceed V8's string limit.
          excludeTurns: true,
          ...(this.sandboxMode(binding)
            ? { sandbox: 'read-only', approvalPolicy: 'on-request' }
            : {}),
          ...(binding.cwd ? { cwd: binding.cwd } : {}),
          ...(binding.model ? { model: binding.model } : {})
        })
        rememberCodexThreadBinding(this.bindings, binding, response)
        this.rememberRuntimeFacts(binding.sessionId, 'thread/resume', response)
        this.readOnlyThreads.delete(binding.sessionId)
      } catch (error) {
        const archived = isCodexArchivedThreadError(error)
        if (!isCodexActiveWriterError(error) && !archived) {
          throw error
        }
        // Official app-server permits thread/read without acquiring the writer.
        // Keep transcript/history visible while another Codex App owns turns.
        const response = await this.request('thread/read', {
          threadId: binding.sessionId,
          includeTurns: false
        })
        rememberCodexThreadBinding(this.bindings, binding, response)
        this.readOnlyThreads.add(binding.sessionId)
        // Why: viewing an archived thread must not unarchive it; only sending new work does.
        if (archived) {
          this.archivedThreads.add(binding.sessionId)
        }
      }
      this.resumed.add(binding.sessionId)
    }
    return { runtimeSessionId: binding.sessionId, messages: [] }
  }

  async createSession(
    binding: native.NativeSessionBinding,
    tools?: NativeSessionToolSet
  ): Promise<{ runtimeSessionId: string }> {
    await this.ensureConnected()
    const additionalMcp = await this.mcpSelections.prepareStart(binding, this.request.bind(this))
    tools ??= this.options.resolveTools?.(binding)
    const { threadId, response } = await startCodexThread(
      this.request.bind(this),
      binding,
      tools,
      this.sandboxMode(binding),
      additionalMcp.config
    )
    this.rememberRuntimeFacts(threadId, 'thread/start', response)
    this.resumed.add(threadId)
    this.mcpSelections.remember(threadId, additionalMcp.values, additionalMcp.additionalNames)
    if (tools) {
      this.tools.register({ ...binding, sessionId: threadId }, tools)
    }
    return { runtimeSessionId: threadId }
  }

  async send(
    binding: native.NativeSessionBinding,
    text: string,
    options?: native.NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    this.pendingSends.set(binding.sessionId, (this.pendingSends.get(binding.sessionId) ?? 0) + 1)
    try {
      return await this.sendTurn(binding, text, options)
    } finally {
      const remaining = (this.pendingSends.get(binding.sessionId) ?? 1) - 1
      if (remaining) {
        this.pendingSends.set(binding.sessionId, remaining)
      } else {
        this.pendingSends.delete(binding.sessionId)
      }
    }
  }

  private async sendTurn(
    binding: native.NativeSessionBinding,
    text: string,
    options?: native.NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    const roleContext = this.options.resolveRoleContext?.(binding) ?? null
    const tools = refreshNativeToolSet(
      this.tools.registeredTools(binding.sessionId) ?? this.options.resolveTools?.(binding),
      binding
    )
    await this.resume(binding, tools)
    if (this.archivedThreads.delete(binding.sessionId)) {
      await this.request('thread/unarchive', { threadId: binding.sessionId })
    }
    if (this.readOnlyThreads.has(binding.sessionId)) {
      const response = await this.request('thread/resume', {
        threadId: binding.sessionId,
        excludeTurns: true,
        ...(this.sandboxMode(binding)
          ? { sandbox: 'read-only', approvalPolicy: 'on-request' }
          : {}),
        ...(binding.cwd ? { cwd: binding.cwd } : {}),
        ...(binding.model ? { model: binding.model } : {})
      })
      this.rememberRuntimeFacts(binding.sessionId, 'thread/resume', response)
      this.readOnlyThreads.delete(binding.sessionId)
    }
    await this.mcpSelections.beforeSend(
      binding,
      this.request.bind(this),
      () =>
        this.turnIds.has(binding.sessionId) || (this.pendingSends.get(binding.sessionId) ?? 0) > 1,
      options?.beforeMutation,
      this.sandboxMode(binding)
    )
    options?.beforeSend()
    this.options.beforeTurnStart?.(binding)
    this.tools.begin(binding, options?.requestOrigin)
    const result = await this.request('turn/start', {
      threadId: binding.sessionId,
      ...(this.sandboxMode(binding)
        ? {
            sandboxPolicy: { type: 'readOnly', networkAccess: false },
            approvalPolicy: 'on-request'
          }
        : {}),
      input: compileCodexInput(managedAgentRolePrompt(text, roleContext), options?.attachments),
      ...(binding.cwd ? { cwd: binding.cwd } : {}),
      ...(binding.model ? { model: binding.model } : {}),
      ...(binding.effort ? { effort: binding.effort } : {}),
      ...this.sessionControls.turnOptions(binding)
    }).catch((error: unknown) => {
      this.tools.end(binding.sessionId)
      throw error
    })
    const turnId = codexProtocol.codexTurnStartId(result)
    if (!turnId) {
      this.tools.end(binding.sessionId)
      throw new Error('Codex app-server turn/start returned no turn id')
    }
    this.turnIds.set(binding.sessionId, turnId)
    this.tools.acknowledge(binding.sessionId, turnId)
    try {
      this.options.afterTurnAccepted?.(binding)
      this.options.recordRoleContext?.(binding, roleContext, turnId)
    } catch (error) {
      // The provider accepted this turn; a persistence failure cannot turn it into a rejected send.
      console.error('[codex-app-server] accepted turn lifecycle update failed', error)
    }
    this.emit({
      binding,
      lifecycle: { state: 'working', turnId, timestamp: Date.now() }
    })
    return { turnId }
  }

  async sendWithReceipt(
    binding: native.NativeSessionBinding,
    text: string,
    options?: native.NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    return this.receipts.wait(binding.sessionId, () => this.send(binding, text, options))
  }

  async verifyDurableTurn(binding: native.NativeSessionBinding, turnId: string, text: string) {
    if (binding.agent !== 'codex' || !turnId) {
      return null
    }
    await this.ensureConnected()
    const response = await readCodexRecentTurns(this.request.bind(this), binding.sessionId)
    const context = this.options.resolveRoleContext?.(binding) ?? null
    return (
      codexDurableTurnReply(response, binding, turnId, managedAgentRolePrompt(text, context)) ??
      (context
        ? codexDurableTurnReply(
            response,
            binding,
            turnId,
            legacyManagedAgentRolePrompt(text, context)
          )
        : null)
    )
  }

  async abort(binding: native.NativeSessionBinding): Promise<void> {
    this.approvals.cancel(binding.sessionId)
    this.tools.end(binding.sessionId)
    const turnId = this.turnIds.get(binding.sessionId)
    if (!turnId) {
      return
    }
    await this.request('turn/interrupt', { threadId: binding.sessionId, turnId })
  }

  close(): Promise<void> {
    if (this.closePromise) {
      return this.closePromise
    }
    this.tools.clear()
    this.approvals.cancel()
    this.closePromise = this.closeOwnedConnection().finally(() => {
      this.closePromise = null
    })
    return this.closePromise
  }

  private async closeOwnedConnection(): Promise<void> {
    if (this.connectPromise) {
      try {
        await this.connectPromise
      } catch (error) {
        if (!this.connection) {
          throw error
        }
      }
    }
    if (this.connection && !(await this.connection.close())) {
      throw new Error('Codex app-server process exit is unverifiable')
    }
    this.context.clear()
    this.rejectAll(new Error('Codex app-server closed'))
  }
}
