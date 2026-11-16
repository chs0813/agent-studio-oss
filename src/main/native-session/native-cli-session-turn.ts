import type { NativeSessionChildProcess } from './native-session-process'
import type {
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import {
  frameText,
  isInjectedTurnResult,
  providerMessageId,
  providerSessionId,
  resultError,
  type CliFrame
} from './native-cli-session-support'
import type { ManagedAgentRoleContext } from '../../shared/managed-agent-role-template-types'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import { parseClaudeContextUsage } from '../../shared/native-chat-context-usage'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'
import { ClaudeStreamItems } from './claude-stream-items'
import { readClaudeRuntimeFacts } from './claude-runtime-facts'
import { NativeSessionTurnInterruptedError } from './native-session-turn-interruption'
import { isClaudeCompactCompletion } from './claude-compact-command'
import {
  hasClaudeQuotaEvidence,
  claudeQuotaResetAt,
  isClaudePreExecutionQuotaFrame
} from './claude-quota-evidence'

export type ActiveNativeCliTurn = {
  requestOrigin?: NativeSessionRequestOrigin
  binding: NativeSessionBinding
  child: NativeSessionChildProcess
  turnId: string
  waitForReceipt: boolean
  aborted: boolean
  stderr: string
  stdoutBuffer: string
  assistantText: string
  streamItems?: ClaudeStreamItems
  providerMessageId?: string
  providerTurnId?: string
  providerSessionId?: string
  identityError?: string
  roleContext?: ManagedAgentRoleContext | null
  completion?: {
    resolve: (result: { turnId: string }) => void
    reject: (error: Error) => void
  }
  terminalResult?: { ok: boolean; error?: string }
  quotaExhausted?: true
  quotaExecutionUnverifiable?: true
  quotaResetAt?: string
  command?: 'compact'
  commandCompleted?: true
  runtimeFacts?: NativeSessionRuntimeFacts
  quotaIdentity?: NativeSessionEvent['quotaIdentity']
}

export type NativeCliTurnCallbacks = Readonly<{
  isCurrent: (turn: ActiveNativeCliTurn) => boolean
  remove: (turn: ActiveNativeCliTurn) => void
  removePendingCreate: (sessionId: string) => void
  emit: (event: NativeSessionEvent) => void
}>

export function consumeNativeCliStdout(
  turn: ActiveNativeCliTurn,
  chunk: string,
  emit: (event: NativeSessionEvent) => void,
  reportRuntimeFacts?: (facts: NativeSessionRuntimeFacts) => void,
  consumeControl?: (frame: unknown) => void
): void {
  // Why: a stopped turn has already reported "interrupted"; the killed CLI still flushes
  // frames, and their "working" events held the session busy with nothing running.
  if (turn.aborted) {
    return
  }
  turn.stdoutBuffer += chunk
  for (;;) {
    const newline = turn.stdoutBuffer.indexOf('\n')
    if (newline === -1) {
      return
    }
    const raw = turn.stdoutBuffer.slice(0, newline)
    turn.stdoutBuffer = turn.stdoutBuffer.slice(newline + 1)
    if (!raw.trim()) {
      continue
    }
    let frame: CliFrame
    try {
      frame = JSON.parse(raw) as CliFrame
    } catch {
      turn.quotaExecutionUnverifiable = true
      continue
    }
    consumeControl?.(frame)
    const messageId = providerMessageId(frame)
    if (messageId) {
      turn.providerMessageId = messageId
    }
    const sessionId = providerSessionId(frame)
    if (sessionId) {
      if (
        sessionId !== turn.binding.sessionId ||
        (turn.providerSessionId && turn.providerSessionId !== sessionId)
      ) {
        turn.identityError = 'native_cli_session_mismatch'
      } else {
        turn.providerSessionId = sessionId
      }
    }
    const providerId = providerMessageId(frame)
    if (providerId) {
      turn.providerTurnId = providerId
    }
    if (isInjectedTurnResult(frame)) {
      // Why: the CLI ran a turn of its own before this one; Studio's reply is still to come.
      continue
    }
    if (
      turn.binding.agent === 'claude' &&
      sessionId === turn.binding.sessionId &&
      !turn.identityError
    ) {
      const facts = readClaudeRuntimeFacts(frame, turn.runtimeFacts)
      if (facts) {
        turn.runtimeFacts = facts
        reportRuntimeFacts?.(facts)
      }
    }
    if (!isClaudePreExecutionQuotaFrame(frame)) {
      turn.quotaExecutionUnverifiable = true
    }
    if (turn.command === 'compact' && !turn.identityError && isClaudeCompactCompletion(frame)) {
      turn.commandCompleted = true
    }
    if (!turn.identityError && turn.binding.agent === 'claude' && hasClaudeQuotaEvidence(frame)) {
      turn.quotaExhausted = true
      turn.quotaResetAt = claudeQuotaResetAt(frame) ?? turn.quotaResetAt
    }
    if (frame.type === 'result') {
      if (!turn.identityError) {
        const contextUsage = parseClaudeContextUsage(frame, new Date().toISOString())
        if (contextUsage) {
          emit({ binding: turn.binding, contextUsage })
        }
      }
      const error = resultError(frame)
      turn.terminalResult = error ? { ok: false, error } : { ok: true }
    } else if (frame.type === 'end') {
      turn.terminalResult = { ok: true }
    }
    if (!turn.identityError) {
      turn.streamItems ??= new ClaudeStreamItems()
      const message = turn.streamItems.receive(frame, turn.providerTurnId ?? turn.turnId)
      if (message) {
        if (message.role === 'assistant') {
          turn.assistantText = message.blocks
            .flatMap((block) =>
              block.type === 'text' && block.presentation !== 'reasoning' ? [block.text] : []
            )
            .join('')
        }
        emit({
          binding: turn.binding,
          message,
          lifecycle: {
            state: 'working',
            turnId: turn.waitForReceipt ? (turn.providerTurnId ?? turn.turnId) : turn.turnId,
            timestamp: Date.now()
          }
        })
        continue
      }
      if (
        turn.streamItems.hasMessages() &&
        (frame.type === 'stream_event' || frame.type === 'assistant')
      ) {
        continue
      }
      if (frame.type === 'result' && turn.streamItems.hasMessages()) {
        continue
      }
    }
    const extracted = frameText(frame)
    if (!extracted.text) {
      if (turn.waitForReceipt && turn.providerTurnId) {
        emitNativeCliAssistant(turn, emit)
      }
      continue
    }
    const next = extracted.replace
      ? extracted.text
      : extracted.text.startsWith(turn.assistantText)
        ? extracted.text
        : `${turn.assistantText}${extracted.text}`
    if (next === turn.assistantText) {
      continue
    }
    turn.assistantText = next
    emitNativeCliAssistant(turn, emit)
  }
}

function emitNativeCliAssistant(
  turn: ActiveNativeCliTurn,
  emit: (event: NativeSessionEvent) => void
): void {
  if (!turn.assistantText || (turn.waitForReceipt && !turn.providerTurnId)) {
    return
  }
  // Task Bus consumers use send() and bind before the provider exposes a
  // assistant id. Keep that non-receipt lifecycle on the local turn. Room's
  // sendWithReceipt() still uses the provider turn id for exact delivery.
  const lifecycleTurnId = turn.waitForReceipt ? (turn.providerTurnId ?? turn.turnId) : turn.turnId
  const messageTurnId = turn.providerTurnId ?? turn.turnId
  emit({
    binding: turn.binding,
    message: {
      id: turn.providerMessageId ?? `${turn.turnId}:assistant`,
      role: 'assistant',
      blocks: [{ type: 'text', text: turn.assistantText }],
      timestamp: Date.now(),
      source: 'hook',
      turnId: messageTurnId
    },
    lifecycle: { state: 'working', turnId: lifecycleTurnId, timestamp: Date.now() }
  })
}

export function nativeCliExitError(
  turn: ActiveNativeCliTurn,
  code: number | null,
  signal: string | null
): string | undefined {
  // Structured provider results outrank wrapper exit codes while the CLI flushes output.
  if (turn.terminalResult) {
    return turn.terminalResult.ok ? undefined : turn.terminalResult.error
  }
  if (turn.commandCompleted && code === 0) {
    return undefined
  }
  if (turn.waitForReceipt) {
    return 'native_cli_result_unconfirmed'
  }
  return code === 0
    ? undefined
    : turn.stderr.trim() || `${turn.binding.agent} exited with ${signal ?? code}`
}

export function finishNativeCliTurn(
  turn: ActiveNativeCliTurn,
  error: string | undefined,
  callbacks: NativeCliTurnCallbacks
): void {
  if (!callbacks.isCurrent(turn)) {
    return
  }
  callbacks.remove(turn)
  const effectiveError =
    error ?? turn.identityError ?? (turn.quotaExhausted ? 'rate_limit' : undefined)
  const receiptTurnId =
    turn.providerTurnId ??
    (turn.commandCompleted && turn.providerSessionId === turn.binding.sessionId
      ? turn.turnId
      : undefined)
  if (!effectiveError) {
    callbacks.removePendingCreate(turn.binding.sessionId)
  }
  const quotaExecutionNotStarted =
    turn.quotaExhausted &&
    !turn.identityError &&
    !turn.aborted &&
    !turn.quotaExecutionUnverifiable &&
    !turn.stderr.trim() &&
    turn.providerSessionId === turn.binding.sessionId &&
    turn.terminalResult?.ok === false
  const lifecycleTurnId = turn.waitForReceipt ? (turn.providerTurnId ?? turn.turnId) : turn.turnId
  callbacks.emit({
    binding: turn.binding,
    ...(effectiveError ? { error: effectiveError } : {}),
    ...(turn.quotaExhausted && !turn.identityError ? { quotaExhausted: true as const } : {}),
    ...(quotaExecutionNotStarted ? { quotaExecutionNotStarted: true as const } : {}),
    ...(turn.quotaResetAt && !turn.identityError ? { quotaResetAt: turn.quotaResetAt } : {}),
    ...(turn.quotaIdentity && !turn.identityError ? { quotaIdentity: turn.quotaIdentity } : {}),
    lifecycle: {
      state: effectiveError ? 'interrupted' : 'completed',
      turnId: lifecycleTurnId,
      timestamp: Date.now()
    }
  })
  if (!turn.completion) {
    return
  }
  if (effectiveError) {
    turn.completion.reject(
      quotaExecutionNotStarted
        ? new NativeSessionTurnInterruptedError(effectiveError, lifecycleTurnId)
        : new Error(effectiveError)
    )
  } else if (!receiptTurnId) {
    turn.completion.reject(new Error('native_cli_turn_unconfirmed'))
  } else {
    turn.completion.resolve({ turnId: receiptTurnId })
  }
}
