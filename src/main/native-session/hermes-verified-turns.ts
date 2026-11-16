import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import { managedAgentRolePrompt, legacyManagedAgentRolePrompt } from './managed-agent-role-context'
import { randomUUID } from 'node:crypto'
import type {
  NativeSessionBinding,
  NativeSessionDurableTurnReceipt,
  NativeSessionEvent,
  NativeSessionSendOptions
} from '../../shared/native-session-adapter-types'
import type { HermesDurableReceipt, HermesReceiptAddress } from './hermes-durable-receipt'
import { hermesPersistedTurnAddress, hermesSavedFinalAddress } from './hermes-persisted-turn'

type Dependencies = {
  request: (method: string, params: Record<string, unknown>) => Promise<unknown>
  read: (
    binding: NativeSessionBinding,
    prompt: string,
    scope?: 'historical',
    address?: HermesReceiptAddress
  ) => HermesDurableReceipt | null
  emit: (event: NativeSessionEvent) => void
  prepare?: (binding: NativeSessionBinding) => Promise<void>
  pollMs?: number
  timeoutMs?: number
}
type Turn = {
  requestOrigin?: NativeSessionRequestOrigin
  binding: NativeSessionBinding
  runtimeId: string
  prompt: string
  turnId: string
  deadline: number | null
  address?: HermesReceiptAddress
  timer?: ReturnType<typeof setTimeout>
  deadlineTimer?: ReturnType<typeof setTimeout>
}

/** Session push frames are hints, not receipts. Only a durable terminal row can finish this turn. */
export class HermesVerifiedTurns {
  private readonly active = new Map<string, Turn>()
  private closed = false
  activeTurnId = (sessionId: string): string | null => this.active.get(sessionId)?.turnId ?? null
  activeRequestOrigin = (sessionId: string) => this.active.get(sessionId)?.requestOrigin
  constructor(private readonly deps: Dependencies) {}

  hasActiveTurn(sessionId?: string): boolean {
    return sessionId ? this.active.has(sessionId) : this.active.size > 0
  }

  acceptPersistedTurn(sessionId: string, runtimeId: string, payload: unknown): void {
    const turn = this.active.get(sessionId)
    const address = hermesPersistedTurnAddress(payload)
    if (turn && turn.runtimeId === runtimeId && address) {
      turn.address = address
    }
  }

  async send(
    binding: NativeSessionBinding,
    runtimeId: string,
    text: string,
    options?: NativeSessionSendOptions
  ): Promise<{ turnId: string }> {
    if (this.closed) {
      throw new Error('hermes_receipt_closed')
    }
    if (this.active.has(binding.sessionId)) {
      throw new Error('hermes_receipt_busy')
    }
    const turnId = `hermes-receipt:${options?.roomWakeId ?? randomUUID()}`
    const turn: Turn = {
      binding,
      requestOrigin: options?.requestOrigin && { ...options.requestOrigin },
      runtimeId,
      turnId,
      prompt: `[Studio message reference: ${turnId}; metadata only, do not echo.]\n\n${text}`,
      deadline: this.deps.timeoutMs === undefined ? null : Date.now() + this.deps.timeoutMs
    }
    this.active.set(binding.sessionId, turn)
    if (turn.deadline !== null) {
      turn.deadlineTimer = setTimeout(
        () => this.fail(turn, 'hermes_receipt_timeout'),
        Math.max(0, turn.deadline - Date.now())
      )
      turn.deadlineTimer.unref?.()
    }
    try {
      const status = await this.status(turn)
      if (!this.current(turn)) {
        throw new Error('hermes_receipt_closed')
      }
      if (status !== 'idle' && status !== 'starting') {
        throw new Error('hermes_receipt_busy')
      }
      options?.beforeSend()
      // Missing/incompatible stores fail before submission; never silently create or migrate a provider DB.
      this.deps.read(binding, turn.prompt)
      await this.deps.prepare?.(binding)
      if (!this.current(turn)) {
        throw new Error('hermes_receipt_closed')
      }
      // Preparing a model can await another RPC; the runtime handle may have changed owners.
      const rechecked = await this.status(turn)
      if (!this.current(turn)) {
        throw new Error('hermes_receipt_closed')
      }
      if (rechecked !== 'idle' && rechecked !== 'starting') {
        throw new Error('hermes_receipt_busy')
      }
      // Model preparation and status checks await native RPCs; authority may change meanwhile.
      options?.beforeSend()
      const accepted = await this.deps.request('prompt.submit', {
        session_id: runtimeId,
        text: turn.prompt
      })
      if (!this.current(turn)) {
        throw new Error('hermes_receipt_closed')
      }
      if (
        !accepted ||
        typeof accepted !== 'object' ||
        (accepted as { status?: unknown }).status !== 'streaming'
      ) {
        throw new Error('hermes_receipt_not_accepted')
      }
      this.deps.emit({ binding, lifecycle: { state: 'working', turnId, timestamp: Date.now() } })
      this.schedule(turn)
      return { turnId }
    } catch (error) {
      this.release(turn)
      throw error
    }
  }

  cancel(sessionId: string): void {
    const turn = this.active.get(sessionId)
    if (turn) {
      this.fail(turn, 'hermes_receipt_interrupted_unconfirmed')
    }
  }

  close(): void {
    this.closed = true
    for (const turn of this.active.values()) {
      this.fail(turn, 'hermes_receipt_closed')
    }
  }

  async verifyManagedDurableTurn(
    binding: NativeSessionBinding,
    runtimeId: string,
    turnId: string,
    text: string,
    context: ManagedAgentRoleContext | null | undefined,
    messageId?: string
  ): Promise<NativeSessionDurableTurnReceipt | null> {
    const receipt = await this.verifyDurableTurn(
      binding,
      runtimeId,
      turnId,
      managedAgentRolePrompt(text, context),
      messageId
    )
    return (
      receipt ??
      (context
        ? this.verifyDurableTurn(
            binding,
            runtimeId,
            turnId,
            legacyManagedAgentRolePrompt(text, context),
            messageId
          )
        : null)
    )
  }

  async verifyDurableTurn(
    binding: NativeSessionBinding,
    runtimeId: string,
    turnId: string,
    text: string,
    messageId?: string
  ): Promise<NativeSessionDurableTurnReceipt | null> {
    if (!/^hermes-receipt:[a-zA-Z0-9_-]{1,200}$/.test(turnId)) {
      throw new Error('hermes_receipt_turn_invalid')
    }
    const turn: Turn = {
      binding,
      runtimeId,
      turnId,
      prompt: `[Studio message reference: ${turnId}; metadata only, do not echo.]\n\n${text}`,
      deadline: Date.now()
    }
    turn.address = hermesSavedFinalAddress(turnId, messageId)
    if (this.closed || this.active.has(binding.sessionId) || (await this.status(turn)) !== 'idle') {
      return null
    }
    const receipt = this.read(turn, 'historical')
    if (!receipt || (await this.status(turn)) !== 'idle') {
      return null
    }
    const rechecked = this.read(turn, 'historical')
    return rechecked && JSON.stringify(receipt) === JSON.stringify(rechecked)
      ? {
          reply: receipt.text,
          messageId: String(receipt.assistantRowId),
          ...(receipt.terminalFailure
            ? { terminalFailure: true as const, errorCode: 'hermes_receipt_native_failed' }
            : {})
        }
      : null
  }

  private async status(turn: Turn): Promise<string> {
    const result = (await this.deps.request('session.active_list', {})) as {
      sessions?: { id?: unknown; session_key?: unknown; status?: unknown }[]
    }
    if (!Array.isArray(result?.sessions)) {
      throw new Error('hermes_receipt_status_unsupported')
    }
    const rows = result.sessions.filter((row) => row?.id === turn.runtimeId)
    if (rows.length !== 1 || rows[0].session_key !== turn.binding.sessionId) {
      throw new Error('hermes_receipt_identity_changed')
    }
    return typeof rows[0].status === 'string' ? rows[0].status : 'unknown'
  }

  private schedule(turn: Turn): void {
    if (!this.current(turn)) {
      return
    }
    turn.timer = setTimeout(() => {
      void this.probe(turn)
    }, this.deps.pollMs ?? 1_000)
    turn.timer.unref?.()
  }

  private async probe(turn: Turn): Promise<void> {
    if (!this.current(turn)) {
      return
    }
    try {
      if (turn.deadline !== null && Date.now() >= turn.deadline) {
        throw new Error('hermes_receipt_timeout')
      }
      const status = await this.status(turn)
      if (!this.current(turn)) {
        return
      }
      if (status === 'idle') {
        const receipt = this.read(turn)
        if (receipt && (await this.status(turn)) === 'idle' && this.current(turn)) {
          const rechecked = this.read(turn)
          if (JSON.stringify(receipt) === JSON.stringify(rechecked)) {
            if (receipt.terminalFailure) {
              this.fail(turn, 'hermes_receipt_native_failed', true)
              return
            }
            this.release(turn)
            this.deps.emit({
              binding: turn.binding,
              message: {
                id: `${turn.turnId}:row:${receipt.assistantRowId}`,
                role: 'assistant',
                blocks: [{ type: 'text', text: receipt.text }],
                source: 'transcript',
                timestamp: Date.now(),
                turnId: turn.turnId
              },
              lifecycle: { state: 'completed', turnId: turn.turnId, timestamp: Date.now() }
            })
            return
          }
        }
      }
      this.schedule(turn)
    } catch (error) {
      const code =
        error instanceof Error && /^hermes_receipt_[a-z_]+$/.test(error.message)
          ? error.message
          : 'hermes_receipt_unconfirmed'
      this.fail(turn, code)
    }
  }

  private current(turn: Turn): boolean {
    return !this.closed && this.active.get(turn.binding.sessionId) === turn
  }
  private read(turn: Turn, scope?: 'historical'): HermesDurableReceipt | null {
    return turn.address
      ? this.deps.read(turn.binding, turn.prompt, scope, turn.address)
      : scope
        ? this.deps.read(turn.binding, turn.prompt, scope)
        : this.deps.read(turn.binding, turn.prompt)
  }
  private release(turn: Turn): void {
    clearTimeout(turn.deadlineTimer)
    clearTimeout(turn.timer)
    if (this.active.get(turn.binding.sessionId) === turn) {
      this.active.delete(turn.binding.sessionId)
    }
  }
  private fail(turn: Turn, code: string, terminalFailure?: true): void {
    if (this.active.get(turn.binding.sessionId) !== turn) {
      return
    }
    this.release(turn)
    this.deps.emit({
      binding: turn.binding,
      error: code,
      ...(terminalFailure ? { terminalFailure } : {}),
      // Only a durable failed-turn boundary proves failure; transport/verification loss stays uncertain.
      lifecycle: { state: 'interrupted', turnId: turn.turnId, timestamp: Date.now() }
    })
  }
}
