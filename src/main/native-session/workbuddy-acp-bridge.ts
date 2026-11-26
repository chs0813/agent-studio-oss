import { watchBackgroundWork } from './native-session-background-registry'
import { AcpRequestError } from './acp-json-rpc-connection'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type {
  NativeSessionBinding,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import { compileAcpPromptBlocks } from './native-session-attachment-codec'
import { WorkBuddyAcpTransport } from './workbuddy-acp-transport'
import { checkWorkBuddySessionBinding } from './workbuddy-session-binding'
import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'
import { acpPromptRefusalReason } from './acp-prompt-refusal'

/** Models the user configured in WorkBuddy (e.g. through Agent Gateway), not account models. */
const WORKBUDDY_LOCAL_MODEL_PREFIX = 'custom-local:'
const WORKBUDDY_GATEWAY_AUTO_MODEL = 'custom-local:agent-gateway-auto'
export class WorkBuddyAcpBridge extends WorkBuddyAcpTransport {
  executionState: 'live' | 'exited' | 'unverifiable' = 'unverifiable'

  private loading: Promise<void> | null = null
  private creating = false
  private recoveryTools: NativeSessionToolSet | undefined
  private recoveryOptions: readonly SessionOptionDescriptor[] | null = null

  constructor(...args: ConstructorParameters<typeof WorkBuddyAcpTransport>) {
    super(...args)
    watchBackgroundWork(this, () => ({
      ...this.boundBinding,
      sessionId: this.runtimeSessionId ?? this.boundBinding.sessionId
    }))
  }

  hasBrowserIdentity(binding: NativeSessionBinding): boolean {
    return (
      this.launchSessionId === binding.sessionId &&
      (!binding.workspaceId || binding.workspaceId === this.boundBinding.workspaceId)
    )
  }

  /**
   * Whether a send or control change for this binding runs on this process. A command still
   * running after its turn keeps it whatever the binding changed; see StandardAcpAdapter.
   */
  serves(binding: NativeSessionBinding): boolean {
    return this.hasBackgroundWork() || (!this.quarantined && this.hasBrowserIdentity(binding))
  }

  /** The agent still works after its turn (a background command); closing would cancel it. */
  hasBackgroundWork(): boolean {
    return !this.busy && !this.quarantined && this.events.hasBackgroundWork()
  }

  /**
   * Whether this live bridge may answer a read: as getBridge would reuse it, or because reopening
   * would cancel its background command. A desktop binding without a cwd goes through getBridge,
   * which resolves the cwd first.
   */
  answersRead(binding: NativeSessionBinding): boolean {
    if (!binding.cwd) {
      return false
    }
    checkWorkBuddySessionBinding(binding, this)
    return this.hasBrowserIdentity(binding) || this.hasBackgroundWork()
  }

  restoreToolsOnResume(tools: NativeSessionToolSet): void {
    this.recoveryTools = tools
  }

  restoreOnResume(options: readonly SessionOptionDescriptor[]): void {
    this.recoveryOptions = structuredClone(options)
  }

  async resume(
    beforeMutation?: () => void
  ): Promise<{ runtimeSessionId: string; messages: NativeChatMessage[] }> {
    if (this.quarantined) {
      throw new Error('workbuddy_bridge_quarantined')
    }
    if (this.creating) {
      throw new Error('native_session_busy')
    }
    if (!this.boundBinding.sessionId.trim()) {
      throw new Error('workbuddy_session_id_required')
    }
    if (!this.resumed) {
      this.loading ??= this.load(beforeMutation).finally(() => {
        this.loading = null
      })
      await this.loading
    }
    return {
      runtimeSessionId: this.boundBinding.sessionId,
      messages: this.events.replaySnapshot()
    }
  }

  private async load(beforeMutation?: () => void): Promise<void> {
    await this.initialize()
    this.events.beginReplay()
    try {
      this.controls.remember(
        await this.connection.request('session/load', this.setup(this.boundBinding.sessionId))
      )
    } finally {
      this.events.finishReplay()
    }
    this.runtimeSessionId = this.boundBinding.sessionId
    await this.pinReportedModel(beforeMutation)
    await this.applySelection(beforeMutation)
    if (this.recoveryOptions) {
      await this.restoreReportedControls(this.recoveryOptions, beforeMutation)
      this.recoveryOptions = null
    }
    if (this.recoveryTools) {
      await this.registerTools(this.recoveryTools)
      this.recoveryTools = undefined
    }
    this.resumed = true
  }

  async create(): Promise<{ runtimeSessionId: string }> {
    if (this.resumed || this.loading || this.busy || this.creating) {
      throw new Error('native_session_busy')
    }
    this.creating = true
    try {
      await this.initialize()
      const result = await this.connection.request('session/new', this.setup())
      const { sessionId } = z.object({ sessionId: z.string().trim().min(1) }).parse(result)
      this.boundBinding.sessionId = sessionId
      this.runtimeSessionId = sessionId
      this.controls.remember(result)
      await this.pinReportedModel()
      await this.applySelection()
      this.resumed = true
      return { runtimeSessionId: sessionId }
    } finally {
      this.creating = false
    }
  }

  /**
   * Without a Studio WorkBuddy account sign-in, a session that names no model and sits on an
   * account model is moved to the user's Agent Gateway model: the CLI cannot read the desktop
   * app's encrypted login, so account models fail "Authentication required", while Gateway
   * models carry their own key.
   */
  private async pinReportedModel(beforeMutation?: () => void): Promise<void> {
    if (this.accountSignedIn || this.boundBinding.model?.trim()) {
      return
    }
    const model = this.controls.read().options.find((option) => option.id === 'model')
    if (model?.kind.type !== 'select') {
      return
    }
    const current = model.kind.currentValue
    if (typeof current === 'string' && current.startsWith(WORKBUDDY_LOCAL_MODEL_PREFIX)) {
      return
    }
    const values = model.kind.choices.map((choice) => choice.value)
    const gateway =
      values.find((value) => value === WORKBUDDY_GATEWAY_AUTO_MODEL) ??
      values.find((value) => value.startsWith(WORKBUDDY_LOCAL_MODEL_PREFIX))
    if (gateway) {
      beforeMutation?.()
      await this.controls.set('model', gateway).catch(() => undefined)
    }
  }

  async applySelection(
    beforeMutation?: () => void,
    selection: Pick<NativeSessionBinding, 'model' | 'effort'> = this.boundBinding
  ): Promise<void> {
    for (const [id, value] of [
      ['model', selection.model],
      ['thought_level', selection.effort]
    ] as const) {
      const desired = value?.trim()
      const option = this.controls.read().options.find((entry) => entry.id === id)
      if (!desired || (option?.kind.type === 'select' && option.kind.currentValue === desired)) {
        continue
      }
      beforeMutation?.()
      await this.controls.set(id, desired)
    }
  }

  async restoreReportedControls(
    options: readonly SessionOptionDescriptor[],
    beforeMutation?: () => void
  ): Promise<void> {
    for (const option of options) {
      const value = option.kind.currentValue
      if (!option.settable || option.valueSource !== 'reported' || value === undefined) {
        continue
      }
      const current = this.controls.read().options.find((entry) => entry.id === option.id)
      if (current?.kind.currentValue !== value) {
        beforeMutation?.()
        await this.controls.set(option.id, value)
      }
    }
  }

  async prompt(
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string; aborted: boolean }> {
    await this.resume(options?.beforeMutation)
    if (this.busy) {
      throw new Error('native_session_busy')
    }
    options?.beforeSend()
    const active = this.events.startPrompt(`workbuddy-acp:${randomUUID()}`, text)
    this.delegates.begin(active.turnId)
    this.busy = true
    this.executionState = 'live'
    try {
      const result = await this.connection.request('session/prompt', {
        sessionId: this.runtimeSessionId,
        prompt: await compileAcpPromptBlocks(text, options?.attachments)
      })
      const stop = z.object({ stopReason: z.string() }).safeParse(result)
      if (!stop.success || !stop.data.stopReason.trim()) {
        throw new Error('workbuddy_terminal_result_invalid')
      }
      this.executionState = 'exited'
      const refusal = acpPromptRefusalReason(result)
      if (refusal && !active.aborted) {
        this.events.finishPrompt(active, refusal, true)
        throw new AcpRequestError(refusal)
      }
      if (stop.data.stopReason === 'cancelled') {
        this.quarantined = true
        active.aborted = true
        this.events.interruptPrompt(active)
      } else if (!active.aborted) {
        this.events.finishPrompt(active)
      }
      return { turnId: active.turnId, aborted: active.aborted }
    } catch (error) {
      if (this.executionState !== 'exited') {
        this.executionState = 'unverifiable'
      }
      if (active.aborted) {
        await this.close()
        this.executionState = 'exited'
        return { turnId: active.turnId, aborted: true }
      }
      this.events.finishPrompt(active, error instanceof Error ? error.message : String(error))
      throw error
    } finally {
      this.delegates.end()
      this.controls.approvals.cancel()
      this.busy = false
    }
  }

  async abort(): Promise<void> {
    this.delegates.end()
    this.controls.approvals.cancel()
    const active = this.events.getActivePrompt()
    this.quarantined = true
    this.respond({ method: 'session/cancel', params: { sessionId: this.runtimeSessionId } })
    if (active) {
      active.aborted = true
      this.events.interruptPrompt(active)
    }
    // A native cancel can leave its prompt pending; stop the owner before permitting recovery.
    await this.close()
  }
}
