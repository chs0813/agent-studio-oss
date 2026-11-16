import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { HermesRoomTools, hermesCliToolsets } from './hermes-room-tools'
import { hermesSessionTranscriptLocator } from './hermes-durable-receipt'
import { managedAgentRolePrompt } from './managed-agent-role-context'
import { recordHermesCompletedRoleContext } from './hermes-role-context'
import { HermesSessionControls } from './hermes-session-controls'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import { refreshHermesContext } from './hermes-context-refresh'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionDurableTurnReceipt,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { stageHermesAttachments } from './hermes-attachment-staging'
import { HermesGatewayConnection } from './hermes-gateway-connection'
import { HERMES_HISTORY_CACHE_TTL_MS, historyMessages } from './hermes-gateway-support'
import { submitHermesPrompt } from './hermes-prompt-submit'
import {
  parseHermesResumeResponse,
  parseHermesCreateResponse,
  type HermesResumedSession
} from './hermes-resume-response'
import { hermesModelSelection } from './hermes-model-selection'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'

/**
 * Native Hermes transport. One adapter owns one supervised `hermes serve`
 * child and one WebSocket; selecting another message never creates another
 * process. The durable session id is passed to session.resume and the
 * returned runtime id is used only for the live turn.
 */
export class HermesGatewayAdapter extends HermesGatewayConnection implements NativeSessionAdapter {
  private readonly roomTools = new HermesRoomTools({
    request: (method, params) => this.request(method, params),
    currentTurnId: (id) => this.verifiedTurns.activeTurnId(id) ?? this.turnIds.get(id) ?? null,
    currentRequestOrigin: (id) => this.verifiedTurns.activeRequestOrigin(id),
    toolsets: () => hermesCliToolsets(this.executionHome(), this.options.profile ?? null)
  })
  private readonly sessionControls = new HermesSessionControls({
    approvals: (binding) => this.serverApprovals.list(binding),
    call: async (binding, method, params = {}) => {
      const runtimeId =
        this.runtimeIds.get(binding.sessionId) ??
        (await this.resumeBinding(binding, true)).runtimeSessionId
      return this.request(method, {
        session_id: runtimeId,
        ...(this.options.profile ? { profile: this.options.profile } : {}),
        ...params
      })
    },
    yolo: (id) => this.sessionYolo.get(id),
    send: (binding, text) => this.send(binding, text),
    busy: (binding) =>
      this.turnIds.has(binding.sessionId) || this.verifiedTurns.hasActiveTurn(binding.sessionId),
    changed: (binding) => this.emitApprovalControlsChanged(binding)
  })
  protected override approvalWaiting(binding: NativeSessionBinding): boolean {
    return (
      super.approvalWaiting(binding) || this.sessionControls.confirmations.list(binding).length > 0
    )
  }
  async getSessionControls(binding: NativeSessionBinding) {
    await this.ensureConnected()
    await this.request('client.capabilities', { server_requests: true })
    return this.sessionControls.read(binding)
  }
  async setSessionControl(binding: NativeSessionBinding, id: string, value: SessionOptionValue) {
    return this.sessionControls.set(binding, id, value)
  }
  runSessionCommand(binding: NativeSessionBinding, command: string, argument?: string) {
    return this.sessionControls.command(binding, command, argument)
  }
  acknowledgeSessionApproval(binding: NativeSessionBinding, requestId: string) {
    return this.sessionControls.acknowledge(binding, requestId)
  }
  respondSessionApproval(binding: NativeSessionBinding, requestId: string, optionId: string) {
    if (this.serverApprovals.respond(binding, requestId, optionId)) {
      return Promise.resolve()
    }
    return this.sessionControls.respond(binding, requestId, optionId)
  }

  private readonly roleContexts = new Map<
    string,
    { binding: NativeSessionBinding; context: ManagedAgentRoleContext }
  >()

  protected override emit(event: NativeSessionEvent): void {
    recordHermesCompletedRoleContext(this.roleContexts, event, this.options)
    super.emit(event)
  }

  override async close(): Promise<void> {
    this.sessionControls.confirmations.cancel()
    await super.close()
    this.roleContexts.clear()
  }

  async verifyDurableTurn(
    binding: NativeSessionBinding,
    turnId: string,
    text: string,
    messageId?: string
  ): Promise<NativeSessionDurableTurnReceipt | null> {
    // Native eager resume can auto-continue an interrupted turn. Receipt review must not run it.
    const resumed = await this.resumeBinding(binding, true)
    return this.verifiedTurns.verifyManagedDurableTurn(
      binding,
      resumed.runtimeSessionId,
      turnId,
      text,
      this.options.resolveRoleContext?.(binding),
      messageId
    )
  }

  async resume(binding: NativeSessionBinding, tools?: NativeSessionToolSet) {
    await this.roomTools.beforeResume(binding, tools, this.historyCache)
    return this.resumeBinding(binding, false)
  }

  private async resumeBinding(
    binding: NativeSessionBinding,
    lazy: boolean
  ): Promise<HermesResumedSession> {
    await this.ensureConnected()
    const runtimeSessionId = this.runtimeIds.get(binding.sessionId)
    const cached = this.historyCache.get(binding.sessionId)
    if (runtimeSessionId && cached && Date.now() - cached.fetchedAt < HERMES_HISTORY_CACHE_TTL_MS) {
      return { runtimeSessionId, messages: cached.messages }
    }
    const inFlight = this.resumeRequests.get(binding.sessionId)
    if (inFlight) {
      return inFlight
    }
    const pending = this.resumeFresh(binding, lazy).finally(() => {
      if (this.resumeRequests.get(binding.sessionId) === pending) {
        this.resumeRequests.delete(binding.sessionId)
      }
    })
    this.resumeRequests.set(binding.sessionId, pending)
    return pending
  }

  async createSession(binding: NativeSessionBinding, tools?: NativeSessionToolSet) {
    await this.ensureConnected()
    const room = await this.roomTools.createParams(binding, tools)
    const created = await this.request('session.create', {
      source: 'desktop',
      ...(binding.cwd ? { cwd: binding.cwd, cwd_explicit: true } : {}),
      ...(binding.model ? hermesModelSelection(binding.model) : {}),
      ...(this.options.profile ? { profile: this.options.profile } : {}),
      // An editor launch has no terminal, and Hermes refuses `cols` for one.
      ...(room?.params ?? { cols: 96 })
    })
    const result = parseHermesCreateResponse(created)
    const runtimeSessionId = result.session_id
    const providerSessionId = result.stored_session_id
    if (!runtimeSessionId || !providerSessionId) {
      throw new Error('Hermes session.create returned no durable session identity')
    }
    await room?.adopt(providerSessionId, runtimeSessionId, created)
    this.runtimeIds.set(providerSessionId, runtimeSessionId)
    this.recordRuntimeModel(
      providerSessionId,
      'session.create',
      parseHermesResumeResponse(result).model
    )
    if (binding.model) {
      this.appliedModels.set(providerSessionId, binding.model)
    }
    const createdBinding = { ...binding, sessionId: providerSessionId }
    const messages = historyMessages(createdBinding, result.messages)
    this.historyCache.set(providerSessionId, { messages, fetchedAt: Date.now() })
    await this.refreshContext(createdBinding, runtimeSessionId)
    const transcriptPath = hermesSessionTranscriptLocator(
      this.executionHome(),
      this.options.profile ?? null,
      providerSessionId
    )
    return { runtimeSessionId, providerSessionId, transcriptPath, messages }
  }

  private async resumeFresh(
    binding: NativeSessionBinding,
    lazy: boolean
  ): Promise<HermesResumedSession> {
    await this.ensureConnected()
    const result = parseHermesResumeResponse(
      await this.roomTools.resume(binding, (room) =>
        this.request('session.resume', {
          session_id: binding.sessionId,
          cols: 96,
          source: 'desktop',
          ...(lazy ? { lazy: true } : {}),
          defer_history: true,
          omit_messages: true,
          ...(this.options.profile ? { profile: this.options.profile } : {}),
          ...room
        })
      )
    )
    if (result.yolo !== undefined) {
      this.sessionYolo.set(binding.sessionId, result.yolo)
    }
    const { runtimeSessionId } = result
    this.runtimeIds.set(binding.sessionId, runtimeSessionId)
    for (const request of result.openRequests) {
      this.serverApprovals.receive(request, this.runtimeIds)
    }
    this.recordRuntimeModel(binding.sessionId, 'session.resume', result.model)
    if (result.model) {
      this.appliedModels.set(binding.sessionId, result.model)
    }
    const messages = historyMessages(binding, result?.messages)
    this.historyCache.set(binding.sessionId, { messages, fetchedAt: Date.now() })
    await this.refreshContext(binding, runtimeSessionId)
    return { runtimeSessionId, messages }
  }

  private refreshContext(binding: NativeSessionBinding, runtimeSessionId: string) {
    const request = (method: string, params: Record<string, unknown>) =>
      this.request(method, params)
    return refreshHermesContext(request, (event) => this.emit(event), binding, runtimeSessionId)
  }

  async send(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    const context = this.options.resolveRoleContext?.(binding)
    await this.ensureConnected()
    const resumed = this.runtimeIds.get(binding.sessionId) ? null : await this.resume(binding)
    const runtimeSessionId = this.runtimeIds.get(binding.sessionId) ?? resumed?.runtimeSessionId
    if (!runtimeSessionId) {
      throw new Error('Hermes session has no runtime id')
    }
    await this.applyWorkspace(binding)
    await this.applyModel(binding)
    options?.beforeSend()
    const prompt = await stageHermesAttachments(
      (method, params) => this.request(method, params),
      runtimeSessionId,
      managedAgentRolePrompt(text, context),
      options?.attachments
    )
    if (
      this.turnIds.has(binding.sessionId) ||
      this.verifiedTurns.hasActiveTurn(binding.sessionId)
    ) {
      throw new Error('Hermes conversation already has an active turn')
    }
    if (context) {
      this.roleContexts.set(binding.sessionId, { binding, context })
    }
    try {
      return submitHermesPrompt(
        { ...this.protocolState(), emit: (event) => this.emit(event) },
        binding,
        runtimeSessionId,
        prompt,
        options
      )
    } catch (error) {
      this.roleContexts.delete(binding.sessionId)
      throw error
    }
  }

  async sendWithReceipt(
    binding: NativeSessionBinding,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    const context = this.options.resolveRoleContext?.(binding)
    const { runtimeSessionId } = await this.resume(binding)
    if (this.turnIds.has(binding.sessionId)) {
      throw new Error('Hermes conversation already has an active turn')
    }
    options?.beforeSend()
    const prompt = await stageHermesAttachments(
      (method, params) => this.request(method, params),
      runtimeSessionId,
      managedAgentRolePrompt(text, context),
      options?.attachments
    )
    if (
      this.verifiedTurns.hasActiveTurn(binding.sessionId) ||
      this.turnIds.has(binding.sessionId)
    ) {
      throw new Error('Hermes conversation already has an active turn')
    }
    if (context) {
      this.roleContexts.set(binding.sessionId, { binding, context })
    }
    try {
      return await this.verifiedTurns.send(binding, runtimeSessionId, prompt, options)
    } catch (error) {
      this.roleContexts.delete(binding.sessionId)
      throw error
    }
  }

  async abort(binding: NativeSessionBinding): Promise<void> {
    this.sessionControls.confirmations.cancel(binding.sessionId)
    this.verifiedTurns.cancel(binding.sessionId)
    const runtimeSessionId = this.runtimeIds.get(binding.sessionId)
    if (!runtimeSessionId) {
      return
    }
    await this.request('session.interrupt', { session_id: runtimeSessionId })
  }
}
